using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TorrentFlow.Store.Migrations
{
    /// <inheritdoc />
    public partial class DietAndWorkLinkIndex : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "JellyfinLibraryPaths");

            migrationBuilder.DropTable(
                name: "JellyfinSuggestionDismissals");

            migrationBuilder.DropTable(
                name: "SearchCache");

            migrationBuilder.DropTable(
                name: "Verdict");

            migrationBuilder.CreateIndex(
                name: "IX_WorkLink_provider_externalId_all",
                table: "WorkLink",
                columns: new[] { "provider", "externalId" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_WorkLink_provider_externalId_all",
                table: "WorkLink");

            migrationBuilder.CreateTable(
                name: "JellyfinLibraryPaths",
                columns: table => new
                {
                    id = table.Column<string>(type: "TEXT", nullable: false),
                    addedAt = table.Column<string>(type: "TEXT", nullable: false),
                    kind = table.Column<string>(type: "TEXT", nullable: false),
                    libraryItemId = table.Column<string>(type: "TEXT", nullable: false),
                    libraryName = table.Column<string>(type: "TEXT", nullable: false),
                    rootId = table.Column<string>(type: "TEXT", nullable: false),
                    serverId = table.Column<string>(type: "TEXT", nullable: false),
                    serverPath = table.Column<string>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_JellyfinLibraryPaths", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "JellyfinSuggestionDismissals",
                columns: table => new
                {
                    userId = table.Column<string>(type: "TEXT", nullable: false),
                    workId = table.Column<string>(type: "TEXT", nullable: false),
                    season = table.Column<int>(type: "INTEGER", nullable: false),
                    episode = table.Column<int>(type: "INTEGER", nullable: false),
                    dismissedAt = table.Column<string>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_JellyfinSuggestionDismissals", x => new { x.userId, x.workId, x.season, x.episode });
                });

            migrationBuilder.CreateTable(
                name: "SearchCache",
                columns: table => new
                {
                    id = table.Column<string>(type: "TEXT", nullable: false),
                    complete = table.Column<bool>(type: "INTEGER", nullable: false),
                    createdAt = table.Column<string>(type: "TEXT", nullable: false),
                    credentialRevision = table.Column<long>(type: "INTEGER", nullable: false),
                    expiresAt = table.Column<string>(type: "TEXT", nullable: false),
                    normalizedQuery = table.Column<string>(type: "TEXT", nullable: false),
                    parserVersion = table.Column<int>(type: "INTEGER", nullable: false),
                    payloadJson = table.Column<string>(type: "TEXT", nullable: false),
                    scopeKey = table.Column<string>(type: "TEXT", nullable: false),
                    sourceId = table.Column<string>(type: "TEXT", nullable: false),
                    sourceRevision = table.Column<long>(type: "INTEGER", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SearchCache", x => x.id);
                    table.CheckConstraint("CK_SearchCache_complete", "\"complete\" IN (0,1)");
                    table.CheckConstraint("CK_SearchCache_credentialRevision", "\"credentialRevision\" >= 0");
                    table.CheckConstraint("CK_SearchCache_parserVersion", "\"parserVersion\" >= 0");
                    table.CheckConstraint("CK_SearchCache_payloadJson", "json_valid(\"payloadJson\")");
                    table.CheckConstraint("CK_SearchCache_sourceRevision", "\"sourceRevision\" >= 0");
                });

            migrationBuilder.CreateTable(
                name: "Verdict",
                columns: table => new
                {
                    hash = table.Column<string>(type: "TEXT", nullable: false),
                    band = table.Column<string>(type: "TEXT", nullable: false),
                    byteSendingPeers = table.Column<int>(type: "INTEGER", nullable: false),
                    bytesDelivered = table.Column<long>(type: "INTEGER", nullable: false),
                    checkedAt = table.Column<string>(type: "TEXT", nullable: false),
                    connectedPeers = table.Column<int>(type: "INTEGER", nullable: false),
                    connectedSeeders = table.Column<int>(type: "INTEGER", nullable: false),
                    expiresAt = table.Column<string>(type: "TEXT", nullable: false),
                    probeMetricsJson = table.Column<string>(type: "TEXT", nullable: true),
                    probeVersion = table.Column<int>(type: "INTEGER", nullable: false),
                    reason = table.Column<string>(type: "TEXT", nullable: false),
                    sampleMilliseconds = table.Column<int>(type: "INTEGER", nullable: false),
                    scrapedSeeders = table.Column<int>(type: "INTEGER", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Verdict", x => x.hash);
                    table.CheckConstraint("CK_Verdict_band", "\"band\" IN ('good','weak','dead','unknown')");
                    table.CheckConstraint("CK_Verdict_bytesDelivered", "\"bytesDelivered\" >= 0");
                    table.CheckConstraint("CK_Verdict_byteSendingPeers", "\"byteSendingPeers\" >= 0");
                    table.CheckConstraint("CK_Verdict_connectedPeers", "\"connectedPeers\" >= 0");
                    table.CheckConstraint("CK_Verdict_connectedSeeders", "\"connectedSeeders\" >= 0");
                    table.CheckConstraint("CK_Verdict_probeMetricsJson", "json_valid(\"probeMetricsJson\")");
                    table.CheckConstraint("CK_Verdict_probeVersion", "\"probeVersion\" >= 0");
                    table.CheckConstraint("CK_Verdict_sampleMilliseconds", "\"sampleMilliseconds\" >= 0");
                    table.CheckConstraint("CK_Verdict_scrapedSeeders", "\"scrapedSeeders\" >= 0");
                    table.ForeignKey(
                        name: "FK_Verdict_Release_hash",
                        column: x => x.hash,
                        principalTable: "Release",
                        principalColumn: "hash",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_JellyfinLibraryPaths_serverId_libraryItemId_serverPath",
                table: "JellyfinLibraryPaths",
                columns: new[] { "serverId", "libraryItemId", "serverPath" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_SearchCache_expiresAt_all",
                table: "SearchCache",
                column: "expiresAt");

            migrationBuilder.CreateIndex(
                name: "IX_SearchCache_normalizedQuery_expiresAt_all",
                table: "SearchCache",
                columns: new[] { "normalizedQuery", "expiresAt" });

            migrationBuilder.CreateIndex(
                name: "IX_SearchCache_normalizedQuery_scopeKey_sourceId_sourceRevision_credentialRevision_parserVersion_all",
                table: "SearchCache",
                columns: new[] { "normalizedQuery", "scopeKey", "sourceId", "sourceRevision", "credentialRevision", "parserVersion" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Verdict_checkedAt_all",
                table: "Verdict",
                column: "checkedAt");

            migrationBuilder.CreateIndex(
                name: "IX_Verdict_expiresAt_all",
                table: "Verdict",
                column: "expiresAt");
        }
    }
}
