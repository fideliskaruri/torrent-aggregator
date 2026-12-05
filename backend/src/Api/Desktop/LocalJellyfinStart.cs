using System.Net;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace TorrentFlow.Api.Desktop;

public sealed record LocalJellyfinStartStatus(bool Available, string State, string Message);

/// <summary>Only the official fixed-name Windows service. No caller-supplied commands or paths.</summary>
public interface ILocalJellyfinController
{
    LocalJellyfinStartStatus Read();
    LocalJellyfinStartStatus Start();
}

/// <summary>SCM boundary; acquiring START access never starts the service.</summary>
public interface IJellyfinServiceAccess
{
    (uint State, int Error) ReadState();
    int ProbeStartAccess();
    int Start();
}

public sealed class LocalJellyfinStart(ILocalJellyfinController controller)
{
    public static bool IsLoopbackServer(string? server) => Uri.TryCreate(server, UriKind.Absolute, out var uri)
        && uri.Scheme is "http" or "https" && string.IsNullOrEmpty(uri.UserInfo)
        && (uri.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase)
            || IPAddress.TryParse(uri.Host.Trim('[', ']'), out var ip) && IPAddress.IsLoopback(ip));

    public LocalJellyfinStartStatus Run(string? configuredServer, bool start)
    {
        if (!IsLoopbackServer(configuredServer))
            return new(false, "unavailable", "Start is available only for Jellyfin configured on this computer. Start a remote server on its own computer.");
        return start ? controller.Start() : controller.Read();
    }
}

public sealed class WindowsLocalJellyfinController : ILocalJellyfinController
{
    // Official service identity: github.com/jellyfin/jellyfin-server-windows/blob/master/README.md
    private const string ServiceName = "JellyfinServer";
    public LocalJellyfinStartStatus Read() => Execute(false);
    public LocalJellyfinStartStatus Start() => Execute(true);

    public static LocalJellyfinStartStatus Inspect(IJellyfinServiceAccess access, bool start)
    {
        var (state, error) = access.ReadState();
        if (error != 0) return Failure(error);
        if (state == 4) return new(true, "running", "The Jellyfin service is running. Check the connection to confirm the server is ready.");
        if (state == 2) return new(true, "starting", "Jellyfin is starting. Waiting for the server to answer.");
        if (state != 1) return new(false, "unavailable", "Jellyfin is changing state. Wait a moment and check the connection again.");
        // Read-only capability must prove that this account can start a stopped service.
        error = access.ProbeStartAccess();
        if (error != 0) return Failure(error);
        if (!start) return new(true, "stopped", "Jellyfin is stopped on this computer.");
        error = access.Start();
        if (error != 0 && error != 1056) return Failure(error);
        return new(true, "starting", "Jellyfin received the start request. Waiting for the server to answer.");
    }

    private static LocalJellyfinStartStatus Execute(bool start)
    {
        if (!OperatingSystem.IsWindows()) return new(false, "unavailable", "Starting Jellyfin here requires its Windows service. Start Jellyfin on its server and check the connection again.");
        using var access = new WindowsServiceAccess();
        return Inspect(access, start);
    }

    private sealed class WindowsServiceAccess : IJellyfinServiceAccess, IDisposable
    {
        private readonly ServiceHandle manager = OpenSCManager(null, null, 1);
        private ServiceHandle? starter;
        private readonly int managerError = Marshal.GetLastWin32Error();
        public (uint State, int Error) ReadState()
        {
            if (manager.IsInvalid) return (0, managerError);
            using var query = OpenService(manager, ServiceName, 4);
            if (query.IsInvalid) return (0, Marshal.GetLastWin32Error());
            return QueryServiceStatus(query, out var status) ? (status.CurrentState, 0) : (0, Marshal.GetLastWin32Error());
        }
        public int ProbeStartAccess()
        {
            starter = OpenService(manager, ServiceName, 16);
            return starter.IsInvalid ? Marshal.GetLastWin32Error() : 0;
        }
        public int Start() => starter is null || starter.IsInvalid ? 5
            : StartService(starter, 0, IntPtr.Zero) ? 0 : Marshal.GetLastWin32Error();
        public void Dispose()
        {
            starter?.Dispose();
            manager.Dispose();
        }
    }

    private static LocalJellyfinStartStatus Failure(int code) => code switch
    {
        5 => new(false, "permissionDenied", "Windows denied permission to start Jellyfin. Start Jellyfin from its tray app or ask the Windows administrator to allow service startup, then check the connection."),
        1060 => new(false, "unavailable", "The Jellyfin Windows service is not installed. Open the Jellyfin tray app on this computer, then check the connection."),
        1058 => new(false, "unavailable", "The Jellyfin Windows service is disabled. Enable it in Windows Services or open the Jellyfin tray app, then check the connection."),
        _ => new(false, "error", $"Windows could not start or inspect Jellyfin (error {code}). Open Jellyfin on this computer and check its service log, then retry.")
    };

    [StructLayout(LayoutKind.Sequential)]
    private struct ServiceStatus
    {
        public uint ServiceType, CurrentState, ControlsAccepted, Win32ExitCode, ServiceSpecificExitCode, CheckPoint, WaitHint;
    }
    private sealed class ServiceHandle : SafeHandleZeroOrMinusOneIsInvalid
    {
        private ServiceHandle() : base(true) { }
        protected override bool ReleaseHandle() => CloseServiceHandle(handle);
    }
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern ServiceHandle OpenSCManager(string? machine, string? database, uint access);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern ServiceHandle OpenService(ServiceHandle manager, string name, uint access);
    [DllImport("advapi32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool QueryServiceStatus(ServiceHandle service, out ServiceStatus status);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool StartService(ServiceHandle service, uint count, IntPtr arguments);
    [DllImport("advapi32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CloseServiceHandle(IntPtr handle);
}
