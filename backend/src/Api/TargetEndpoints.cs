using System.Text.Json;
using System.Text.Json.Serialization;
using TorrentFlow.Targets;

namespace TorrentFlow.Api;

internal static class TargetEndpoints
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
        { Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) } };

    internal static void MapTargets(this WebApplication app)
    {
        app.MapPut("/api/title/{workKey}/quality", async (string workKey, QualityInput input,
            TargetPipeline pipeline, CancellationToken ct) =>
        {
            try { return Results.Json(await pipeline.SetQualityAsync(workKey, input.Resolution, ct), Json); }
            catch (ArgumentException ex) { return Results.BadRequest(new { error = ex.Message }); }
        });
    }
    internal sealed record QualityInput(int? Resolution);
}
