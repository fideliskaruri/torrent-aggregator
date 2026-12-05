namespace TorrentFlow.Domain;

public sealed record AppEvent(string Type, string? WorkKey = null);

public interface IAppEventPublisher
{
    void Publish(string type, string? workKey = null);
}
