namespace TorrentFlow.Library;

public static class StorageIdentity
{
    public static string MarkerPath(string rootPath) => Path.Combine(rootPath, ".torrentflow-root");

    public static string MarkerContents(string rootId, string volumeSerial) => $"{rootId}\n{volumeSerial}\n";

    public static void WriteMarker(string rootPath, string rootId, string volumeSerial)
    {
        var destination = MarkerPath(rootPath);
        var temporary = destination + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllText(temporary, MarkerContents(rootId, volumeSerial));
            // Same-directory replacement leaves the previous marker intact if writing
            // the replacement fails; never truncate the trusted marker in place.
            File.Move(temporary, destination, true);
        }
        finally { File.Delete(temporary); }
    }


    // Missing identity is a definite review condition; an unreadable marker is an I/O failure,
    // so callers can retry it as offline rather than claiming the disk changed.
    public static (bool Exists, bool Matches) ReadMarker(string rootPath, string rootId, string volumeSerial)
    {
        try
        {
            var contents = File.ReadAllText(MarkerPath(rootPath));
            return (true, contents == MarkerContents(rootId, volumeSerial));
        }
        catch (FileNotFoundException) { return (false, false); }
        catch (DirectoryNotFoundException) { return (false, false); }
    }

    public static string? ReadMarker(string rootPath)
    {
        try { return File.ReadAllText(MarkerPath(rootPath)); }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
    }

    public static bool MarkerMatches(string rootPath, string rootId, string volumeSerial)
    {
        try { return File.ReadAllText(MarkerPath(rootPath)) == MarkerContents(rootId, volumeSerial); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException) { return false; }
    }
}
