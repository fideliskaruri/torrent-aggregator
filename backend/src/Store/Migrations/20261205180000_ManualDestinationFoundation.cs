using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace TorrentFlow.Store.Migrations;

[DbContext(typeof(TorrentFlowDbContext))]
[Migration("20261205180000_ManualDestinationFoundation")]
public sealed class ManualDestinationFoundation : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>("destinationRootId", "Target", type: "TEXT", nullable: true);
        migrationBuilder.AddColumn<string>("destinationDirectory", "Target", type: "TEXT", nullable: true);
        migrationBuilder.AddColumn<bool>("automaticPlacementAllowed", "StorageRoot", type: "INTEGER", nullable: false, defaultValue: true);
        migrationBuilder.CreateIndex("IX_Target_destinationRootId_all", "Target", "destinationRootId");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropIndex("IX_Target_destinationRootId_all", "Target");
        migrationBuilder.DropColumn("destinationRootId", "Target");
        migrationBuilder.DropColumn("destinationDirectory", "Target");
        migrationBuilder.DropColumn("automaticPlacementAllowed", "StorageRoot");
    }
}
