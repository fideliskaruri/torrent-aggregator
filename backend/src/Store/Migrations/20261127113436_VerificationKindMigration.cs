using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TorrentFlow.Store.Migrations
{
    /// <inheritdoc />
    public partial class VerificationKindMigration : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "verificationKind",
                table: "FileOperation",
                type: "TEXT",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // The preceding hand-authored migration has no target model for SQLite's rebuild generator.
            migrationBuilder.Sql("ALTER TABLE \"FileOperation\" DROP COLUMN \"verificationKind\";");
        }
    }
}
