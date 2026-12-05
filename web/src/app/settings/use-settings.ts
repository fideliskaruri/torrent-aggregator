import { useApiMutation } from "@/hooks/use-api-mutation";
import { useEffect, useRef, useState } from "react";
import { useSessionInfo } from "@/lib/session";
import { useCapabilities } from "@/lib/capabilities";
import { useApiQuery } from "@/hooks/use-api-query";
import type { SettingsData, SettingsPatch } from "./settings-types";
import { notifyDownloadLimitsChanged } from "@/lib/download-limits";

interface SettingsResponse {
  settings?: SettingsData | null;
}

export function useSettings() {
  const session = useSessionInfo();
  const capabilities = useCapabilities();
  const actor = JSON.stringify([session.role, session.via, session.email, capabilities.role]);
  const lifetime = useRef({ actor, alive: true });
  if (lifetime.current.actor !== actor) lifetime.current = { actor, alive: true };
  useEffect(() => {
    const scope = lifetime.current;
    scope.alive = true;
    return () => { scope.alive = false; };
  }, [actor]);
  const query = useApiQuery<SettingsData>("/api/settings/client", {
    emptyOnUnauthorized: false,
    select: (json) => {
      const settings = (json as SettingsResponse | null)?.settings;
      if (!settings) throw new Error("Could not load settings.");
      return settings;
    },
  });
  const mutation = useApiMutation<SettingsPatch, SettingsResponse>("/api/settings/client", "PUT");
  const [failure, setFailure] = useState<{ scope: object; area: "downloads" | "quality"; message: string } | null>(null);
  type SaveOperation = { scope: object; area: "downloads" | "quality" };
  const inFlight = useRef<SaveOperation | null>(null);
  const [busy, setBusy] = useState<SaveOperation | null>(null);
  const [acknowledged, setAcknowledged] = useState<{
    scope: object; area: "downloads" | "quality"; settings: SettingsData; readGeneration: number;
  } | null>(null);

  async function save(patch: SettingsPatch) {
    const scope = lifetime.current;
    if (inFlight.current?.scope === scope) return false;
    const current = () => scope.alive && lifetime.current === scope;
    const area = "maxActiveDownloads" in patch ? "downloads" : "quality";
    const operation: SaveOperation = { scope, area };
    inFlight.current = operation;
    setBusy(operation);
    setFailure(null);
    try {
      const response = await mutation.run(patch);
      if (response?.settings && area === "downloads") notifyDownloadLimitsChanged();
      if (!current()) return false;
      if (!response?.settings) throw new Error("The save response did not confirm your settings. Reload saved values before retrying.");
      const readGeneration = query.refetchWithGeneration();
      setAcknowledged({ scope, area, settings: response.settings, readGeneration });
      return true;
    } catch (error) {
      if (!current()) return false;
      setFailure({ scope, area, message: error instanceof Error ? error.message : "Could not save settings." });
      return false;
    } finally {
      if (inFlight.current === operation) {
        inFlight.current = null;
        if (current()) setBusy(null);
      }
    }
  }

  const error = failure?.scope === lifetime.current ? failure : null;
  const savingArea = busy?.scope === lifetime.current ? busy.area : null;
  const confirmed = acknowledged?.scope === lifetime.current &&
    query.dataAttempt < acknowledged.readGeneration ? acknowledged.settings : query.data;
  const savedArea = acknowledged?.scope === lifetime.current ? acknowledged.area : null;
  return { query: { ...query, data: confirmed }, save, saving: savingArea !== null, savingArea, savedArea, saveError: error };
}
