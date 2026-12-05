using System.Collections.Immutable;
using System.Threading.Channels;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using TorrentFlow.Domain;

namespace TorrentFlow.Store;

public static class StoreModule
{
    public static IServiceCollection AddStore(this IServiceCollection services, string databasePath)
    {
        var connection = new SqliteConnectionStringBuilder
        {
            DataSource = databasePath, ForeignKeys = true, DefaultTimeout = 5, Pooling = true,
        }.ToString();
        services.AddDbContextFactory<TorrentFlowDbContext>(options => options.UseSqlite(connection)
            .AddInterceptors(new SqlitePragmas()));
        services.AddSingleton<StoreReadiness>();
        services.AddScoped(sp => new StoreDatabase(sp.GetRequiredService<TorrentFlowDbContext>(),
            sp.GetRequiredService<StoreReadiness>(), connection));
        services.AddScoped(sp => new TargetStore(sp.GetRequiredService<TorrentFlowDbContext>(),
            sp.GetRequiredService<ITargetEvents>()));
        services.AddSingleton<IJellyfinJobWakeup, JellyfinJobWakeup>();
        services.AddSingleton<TargetWakeup>();
        services.AddSingleton<TargetEvents>();
        services.AddSingleton<ITargetEvents, SignallingTargetEvents>();
        services.AddScoped<NotificationRepository>(sp => new NotificationRepository(
            sp.GetRequiredService<TorrentFlowDbContext>(), sp.GetService<IAppEventPublisher>()));
        services.AddScoped<ILibraryRepository>(sp => new LibraryRepository(sp.GetRequiredService<TorrentFlowDbContext>()));
        services.AddScoped<ImportReviewRepository>(sp => new ImportReviewRepository(sp.GetRequiredService<TorrentFlowDbContext>()));
        return services;
    }
}

internal sealed class StoreReadiness
{
    internal volatile bool Validated;
}

public sealed class TargetWakeup
{
    private readonly Channel<bool> signal = Channel.CreateBounded<bool>(new BoundedChannelOptions(1)
    {
        SingleReader = true,
        AllowSynchronousContinuations = false,
        FullMode = BoundedChannelFullMode.DropWrite,
    });

    public void Signal() => signal.Writer.TryWrite(true);

    public async Task<bool> WaitAsync(TimeSpan timeout, CancellationToken cancellationToken)
    {
        if (timeout <= TimeSpan.Zero) return signal.Reader.TryRead(out _);
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        deadline.CancelAfter(timeout);
        try { return await signal.Reader.ReadAsync(deadline.Token); }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested) { return false; }
    }
}

internal sealed class SignallingTargetEvents(TargetEvents inner, TargetWakeup wakeup,
    IAppEventPublisher? appEvents = null) : ITargetEvents
{
    public void Publish(ImmutableArray<StoreRow> rows)
    {
        inner.Publish(rows);
        var wakePipeline = false;
        var notifyDownloads = false;
        var notifyWatchlist = false;
        var notifyNotifications = false;
        foreach (var row in rows)
        {
            switch (row)
            {
                case TargetRow or DownloadRow or ScopeIntentRow or RawIntentRow:
                    wakePipeline = true;
                    notifyDownloads = true;
                    break;
                case DownloadFileRow or MediaFileRow:
                    notifyDownloads = true;
                    break;
                case SettingRow:
                    wakePipeline = true;
                    break;
                case WatchItemRow or FollowRow:
                    notifyWatchlist = true;
                    break;
                case NotificationRow:
                    notifyNotifications = true;
                    break;
            }
        }
        if (wakePipeline) wakeup.Signal();
        if (notifyDownloads) appEvents?.Publish("downloads");
        if (notifyWatchlist) appEvents?.Publish("watchlist");
        if (notifyNotifications) appEvents?.Publish("notifications");
    }

    public IAsyncEnumerable<ImmutableArray<StoreRow>> ReadAllAsync(CancellationToken cancellationToken) =>
        inner.ReadAllAsync(cancellationToken);
}

internal sealed class SqlitePragmas : DbConnectionInterceptor
{
    private const string Pragmas = "PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-16000;";

    public override void ConnectionOpened(System.Data.Common.DbConnection connection, ConnectionEndEventData eventData)
    {
        using var command = connection.CreateCommand();
        command.CommandText = Pragmas;
        command.ExecuteNonQuery();
    }

    public override async Task ConnectionOpenedAsync(System.Data.Common.DbConnection connection,
        ConnectionEndEventData eventData, CancellationToken cancellationToken = default)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = Pragmas;
        await command.ExecuteNonQueryAsync(cancellationToken);
    }
}

public sealed class StoreDatabase
{
    private readonly TorrentFlowDbContext db;
    private readonly StoreReadiness? readiness;
    private readonly string? connectionString;
    internal StoreDatabase(TorrentFlowDbContext db, StoreReadiness? readiness = null, string? connectionString = null)
    {
        this.db = db;
        this.readiness = readiness;
        this.connectionString = connectionString;
    }

    public async Task<T?> ReadSettingRawAsync<T>(string section, CancellationToken ct = default) where T : class
    {
        if (connectionString is null) return null;
        try
        {
            await using var conn = new SqliteConnection(connectionString);
            await conn.OpenAsync(ct);
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT valueJson FROM Setting WHERE section = $s LIMIT 1;";
            cmd.Parameters.AddWithValue("$s", section);
            return await cmd.ExecuteScalarAsync(ct) is string json ? StoreJson.Deserialize<T>(json) : null;
        }
        catch (Exception ex) when (ex is SqliteException or System.Text.Json.JsonException)
        {
            return null;
        }
    }

    public async Task<bool> UserExistsRawAsync(string id, CancellationToken ct = default)
    {
        if (connectionString is null) return false;
        await using var conn = new SqliteConnection(connectionString);
        await conn.OpenAsync(ct);
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT 1 FROM User WHERE id = $id LIMIT 1;";
        cmd.Parameters.AddWithValue("$id", id);
        return await cmd.ExecuteScalarAsync(ct) is not null;
    }

    public async Task<int> CountUnreadNotificationsRawAsync(string userId, CancellationToken ct = default)
    {
        if (connectionString is null)
            return await db.Notifications.CountAsync(n => n.UserId == userId && n.ReadAt == null, ct);
        await using var conn = new SqliteConnection(connectionString);
        await conn.OpenAsync(ct);
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT COUNT(*) FROM Notification WHERE userId = $u AND readAt IS NULL;";
        cmd.Parameters.AddWithValue("$u", userId);
        return Convert.ToInt32(await cmd.ExecuteScalarAsync(ct));
    }

    private static readonly Lazy<(string? Latest, int Count)> ExpectedMigrations = new(() =>
    {
        var ids = typeof(TorrentFlowDbContext).Assembly.GetTypes()
            .Select(t => (Microsoft.EntityFrameworkCore.Migrations.MigrationAttribute?)Attribute.GetCustomAttribute(
                t, typeof(Microsoft.EntityFrameworkCore.Migrations.MigrationAttribute)))
            .Where(a => a is not null)
            .Select(a => a!.Id)
            .OrderBy(id => id, StringComparer.Ordinal)
            .ToArray();
        return (ids.LastOrDefault(), ids.Length);
    });

    public async Task InitializeAsync(SecretReference? tmdb, bool schedulerDisabled, CancellationToken ct = default)
    {
        // Ultra-fast raw SQLite startup path: skip EF Core model build & MigrateAsync when schema & defaults are already current.
        if (connectionString is not null && tmdb is null && !schedulerDisabled)
        {
            await using var raw = new SqliteConnection(connectionString);
            await raw.OpenAsync(ct);
            await using (var wal = raw.CreateCommand())
            {
                wal.CommandText = "PRAGMA journal_mode=WAL;";
                await wal.ExecuteNonQueryAsync(ct);
            }
            if (await IsSchemaUpToDateAsync(raw, ct))
            {
                var existingRaw = await ReadSettingIdsAsync(raw, ct);
                var expectedDefaults = SettingsCatalog.Defaults(null, false);
                var schedulerRow = await ReadSettingRawAsync<SchedulerSettings>("scheduler", ct);
                if (expectedDefaults.All(row => existingRaw.Contains(row.Id)) && schedulerRow is { Enabled: true })
                {
                    if (readiness is not null) readiness.Validated = true;
                    return;
                }
            }
        }

        await db.Database.OpenConnectionAsync(ct);
        await db.Database.ExecuteSqlRawAsync("PRAGMA journal_mode=WAL;", ct);
        var upToDate = await IsSchemaUpToDateAsync(db.Database.GetDbConnection(), ct);
        if (!upToDate)
        {
            await db.Database.MigrateAsync(ct);
            await db.Database.ExecuteSqlRawAsync("""
                CREATE TABLE IF NOT EXISTS ImportReview(
                    id TEXT PRIMARY KEY, snapshot TEXT NOT NULL CHECK(json_valid(snapshot)));
                CREATE TABLE IF NOT EXISTS ImportDecision(
                    reviewId TEXT NOT NULL REFERENCES ImportReview(id),
                    itemId TEXT NOT NULL, decision TEXT NOT NULL, decidedAt TEXT NOT NULL,
                    PRIMARY KEY(reviewId,itemId));
                """, ct);
        }
        var defaults = SettingsCatalog.Defaults(tmdb, schedulerDisabled);
        var existingIds = await ReadSettingIdsAsync(db.Database.GetDbConnection(), ct);
        var missing = defaults.Where(row => !existingIds.Contains(row.Id)).ToArray();
        if (missing.Length > 0)
        {
            db.Settings.AddRange(missing);
            await db.SaveChangesAsync(ct);
        }
        if (tmdb is not null)
        {
            var row = await db.Settings.SingleAsync(s => s.Id == "metadata", ct);
            var value = SettingsCatalog.Read<MetadataSettings>(row);
            if (value.TmdbCredential != tmdb)
            {
                var updated = row with { Value = System.Text.Json.JsonSerializer.SerializeToElement(value with { TmdbCredential = tmdb }, StoreJson.Options),
                    Revision = row.Revision + 1, UpdatedAt = DateTimeOffset.UtcNow };
                db.Entry(row).CurrentValues.SetValues(updated);
                await db.SaveChangesAsync(ct);
            }
        }
        var schedulerRowDb = await db.Settings.SingleAsync(s => s.Id == "scheduler", ct);
        var schedulerValue = SettingsCatalog.Read<SchedulerSettings>(schedulerRowDb);
        var desiredEnabled = !schedulerDisabled;
        if (schedulerValue.Enabled != desiredEnabled)
        {
            var updated = schedulerRowDb with
            {
                Value = System.Text.Json.JsonSerializer.SerializeToElement(schedulerValue with { Enabled = desiredEnabled }, StoreJson.Options),
                Revision = schedulerRowDb.Revision + 1,
                UpdatedAt = DateTimeOffset.UtcNow,
            };
            db.Entry(schedulerRowDb).CurrentValues.SetValues(updated);
            await db.SaveChangesAsync(ct);
        }
        db.ChangeTracker.Clear();
        await db.Database.CloseConnectionAsync();
        if (readiness is not null) readiness.Validated = true;
    }

    private static async Task<bool> IsSchemaUpToDateAsync(System.Data.Common.DbConnection connection, CancellationToken ct)
    {
        var (latest, count) = ExpectedMigrations.Value;
        if (latest is null || count == 0) return false;
        try
        {
            await using var cmd = connection.CreateCommand();
            cmd.CommandText = """
                SELECT (SELECT MigrationId FROM __EFMigrationsHistory ORDER BY MigrationId DESC LIMIT 1),
                       (SELECT COUNT(*) FROM __EFMigrationsHistory),
                       (SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('ImportReview','ImportDecision'));
                """;
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct) || reader.IsDBNull(0)) return false;
            var appliedLatest = reader.GetString(0);
            var appliedCount = reader.GetInt32(1);
            var extraTables = reader.GetInt32(2);
            return string.Equals(appliedLatest, latest, StringComparison.Ordinal) &&
                appliedCount == count && extraTables == 2;
        }
        catch (SqliteException)
        {
            return false;
        }
    }

    private static async Task<HashSet<string>> ReadSettingIdsAsync(System.Data.Common.DbConnection connection, CancellationToken ct)
    {
        var ids = new HashSet<string>(StringComparer.Ordinal);
        await using var cmd = connection.CreateCommand();
        cmd.CommandText = "SELECT section FROM Setting;";
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
            if (!reader.IsDBNull(0)) ids.Add(reader.GetString(0));
        return ids;
    }

    public async Task<bool> IsReadyAsync(CancellationToken ct = default)
    {
        try
        {
            if (readiness is { Validated: true })
            {
                if (connectionString is not null)
                {
                    await using var conn = new SqliteConnection(connectionString);
                    await conn.OpenAsync(ct);
                    await using var cmd = conn.CreateCommand();
                    cmd.CommandText = "SELECT 1;";
                    return Convert.ToInt64(await cmd.ExecuteScalarAsync(ct)) == 1;
                }
                var ok = await db.Database.SqlQueryRaw<int>("SELECT 1 AS Value").SingleAsync(ct);
                return ok == 1;
            }
            if ((await db.Database.GetPendingMigrationsAsync(ct)).Any()) return false;
            var existingTables = await db.Database.SqlQueryRaw<string>(
                "SELECT name AS Value FROM sqlite_master WHERE type='table'").ToListAsync(ct);
            var requiredTables = db.Model.GetEntityTypes()
                .Where(entity => !entity.ClrType.IsAbstract && typeof(StoreRow).IsAssignableFrom(entity.ClrType))
                .Select(entity => entity.GetTableName()).Where(name => name is not null).ToHashSet();
            if (!requiredTables.IsSubsetOf(existingTables)) return false;
            var rows = await db.Settings.AsNoTracking().ToListAsync(ct);
            var required = SettingsCatalog.Defaults(null, false).Select(s => s.Id).ToHashSet();
            var actual = rows.Select(r => r.Id).ToHashSet();
            if (!actual.SetEquals(required)) return false;
            foreach (var row in rows) SettingsCatalog.Validate(row);
            if (readiness is not null) readiness.Validated = true;
            return true;
        }
        catch (Exception ex) when (!ct.IsCancellationRequested && ex is SqliteException or InvalidOperationException or System.Text.Json.JsonException or ArgumentException)
        {
            return false;
        }
    }
}
