namespace TorrentFlow.Domain;

/// The exact automation epoch whose scope was used to choose a new target.
public sealed record FollowAdmissionExpectation(string Id, string WorkId, DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt, long Version)
{
    public static FollowAdmissionExpectation From(FollowRow follow) =>
        new(follow.Id, follow.WorkId, follow.CreatedAt, follow.UpdatedAt, follow.Version);
}

public sealed class FollowAdmissionChangedException() : InvalidOperationException(
    "Auto-download changed before this item could be queued. Check its current settings.") { }
