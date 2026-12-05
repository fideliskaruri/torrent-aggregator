using System.IO;
using Microsoft.Win32.SafeHandles;

namespace TorrentFlow.Domain;

/// <summary>A native payload object held open with other writers and renames denied. Disposal releases it.</summary>
public interface IPayloadLease : IDisposable
{
    SafeFileHandle Handle { get; }
    FileStream Stream { get; }
    string Identity { get; }
    string Path { get; }
    long Length { get; }
    void MoveTo(string destination);
    void FlushWrites();
    Task<string> DigestAsync(CancellationToken ct);
}

/// <summary>Opens a payload object for a bounded lease. Read-only callers must not gain write access.</summary>
public interface IPayloadLeaseFactory
{
    IPayloadLease Open(string path, bool writable);
}

public static class PayloadVerificationKinds
{
    /// <summary>The engine verified every touching piece through a retained lease; no whole-file digest exists.</summary>
    public const string EngineOwnedPiecesV1 = "engine_owned_pieces_v1";
}
