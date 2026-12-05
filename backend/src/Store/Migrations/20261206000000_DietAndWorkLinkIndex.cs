using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace TorrentFlow.Store.Migrations;

[DbContext(typeof(TorrentFlowDbContext))]
[Migration("20261206000000_DietAndWorkLinkIndex")]
public sealed class DietAndWorkLinkIndex : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateIndex(
            name: "IX_WorkLink_provider_externalId_all",
            table: "WorkLink",
            columns: ["provider", "externalId"]);
        migrationBuilder.Sql("DROP TABLE IF EXISTS \"Verdict\";");
        migrationBuilder.Sql("DROP TABLE IF EXISTS \"SearchCache\";");
        migrationBuilder.Sql("DROP TABLE IF EXISTS \"JellyfinLibraryPaths\";");
        migrationBuilder.Sql("DROP TABLE IF EXISTS \"JellyfinSuggestionDismissals\";");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropIndex(
            name: "IX_WorkLink_provider_externalId_all",
            table: "WorkLink");
    }
}
