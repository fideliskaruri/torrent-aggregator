import { send, type ApiResponse } from "@/lib/api";

export const JELLYFIN_URL = "/api/settings/jellyfin";

export type JellyfinConnection = "ok" | "unreachable" | "unauthorized" | "notConfigured";

export type JellyfinStatus = {
  serverUrl: string | null;
  userId: string | null;
  configured: boolean;
  userName: string | null;
  isAdmin: boolean;
  serverId: string | null;
  serverName: string | null;
  publicUrl: string | null;
  connection: JellyfinConnection;
  message: string;
};

export type JellyfinOptions = Partial<Pick<JellyfinStatus, "publicUrl">>;

function messageOf(body: unknown, fallback: string): string {
  if (body && typeof body === "object") {
    for (const key of ["message", "error", "detail"] as const) {
      const value = (body as Record<string, unknown>)[key];
      if (typeof value === "string" && value.trim() && value.length < 300) return value.trim();
    }
  }
  return fallback;
}

async function expect<T>(pending: Promise<ApiResponse<T>>, fallback: string): Promise<T> {
  const response = await pending;
  if (!response.ok || response.data == null) throw new Error(messageOf(response.data, fallback));
  return response.data;
}

export function signIn(serverUrl: string, username: string, password: string) {
  return expect(send<JellyfinStatus>(`${JELLYFIN_URL}/signin`, { method: "POST", body: { serverUrl, username, password } }),
    "Could not sign in to Jellyfin. Check the address, username and password.");
}

export function connectWithKey(serverUrl: string, userId: string, apiKey: string) {
  return expect(send<JellyfinStatus>(JELLYFIN_URL, { method: "PUT", body: { serverUrl, userId, apiKey } }),
    "Could not connect. Check the address, API key and user ID.");
}

export function disconnect() {
  return expect(send<JellyfinStatus>(JELLYFIN_URL, { method: "DELETE" }), "Could not disconnect Jellyfin. Try again.");
}

/** Explicit user retry bypasses the passive status cache. */
export function checkConnection(signal?: AbortSignal) {
  return expect(send<JellyfinStatus>(`${JELLYFIN_URL}/check`, { method: "POST", signal }),
    "Could not check the Jellyfin connection. Try again.");
}

export function saveOptions(options: JellyfinOptions) {
  return expect(send<JellyfinStatus>(`${JELLYFIN_URL}/options`, { method: "PATCH", body: options }),
    "Could not save this change. Try again.");
}

/** Trigger an immediate Jellyfin library refresh. */
export async function scanLibrary(): Promise<string> {
  const response = await send<{ ok?: boolean; message?: string }>(`${JELLYFIN_URL}/scan`, { method: "POST" });
  if (!response.ok || response.data?.ok === false) {
    throw new Error(messageOf(response.data, "Could not trigger a Jellyfin library scan. Try again."));
  }
  return messageOf(response.data, "Jellyfin library scan started.");
}

export function connectedLine(status: JellyfinStatus): string {
  if (status.connection === "ok") {
    const who = status.userName ?? "your account";
    return status.isAdmin ? `Connected as ${who} (admin)` : `Connected as ${who}`;
  }
  if (status.connection === "unreachable") return "Jellyfin is not answering";
  if (status.connection === "unauthorized") return "Jellyfin refused the sign-in";
  return "Not connected";
}
