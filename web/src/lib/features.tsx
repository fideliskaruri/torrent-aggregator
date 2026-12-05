import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { useApiQuery } from "@/hooks/use-api-query";
import { displayPath, type DisplayPathMapping } from "@/lib/display-path";
import { useSessionInfo } from "@/lib/session";

export interface Features {
  runningInContainer: boolean;
  openFolder: boolean;
  displayPathMappings: DisplayPathMapping[];
}

const NO_FEATURES: Features = { runningInContainer: false, openFolder: false, displayPathMappings: [] };

const FeaturesContext = createContext<Features>(NO_FEATURES);

function parseFeatures(json: unknown): Features {
  const body = (json ?? {}) as Partial<Record<keyof Features, unknown>>;
  return {
    runningInContainer: body.runningInContainer === true,
    openFolder: body.openFolder === true,
    displayPathMappings: Array.isArray(body.displayPathMappings)
      ? (body.displayPathMappings as DisplayPathMapping[])
      : [],
  };
}

/**
 * Static server features. They never change while the server runs, so they are
 * read once: from `/api/me` when the server folds them in, otherwise from one
 * `/api/features` call after `/api/me` settles. No polling.
 */
export function FeaturesProvider({ children }: { children: ReactNode }) {
  const session = useSessionInfo();
  const fromMe = session.features;
  const settled = session.known || session.failed;
  const { data } = useApiQuery<Features>("/api/features", {
    enabled: settled && fromMe == null,
    emptyOnUnauthorized: false,
    select: parseFeatures,
  });
  const source = fromMe != null ? parseFeatures(fromMe) : data;
  // `/api/me` re-parses every poll: key the context on content, not identity.
  const key = source ? JSON.stringify(source) : "";
  const value = useMemo<Features>(
    () => (key ? (JSON.parse(key) as Features) : NO_FEATURES),
    [key],
  );
  return <FeaturesContext.Provider value={value}>{children}</FeaturesContext.Provider>;
}

export function useFeatures(): Features {
  return useContext(FeaturesContext);
}

export function useDisplayPath(): (path: string) => string {
  const { displayPathMappings } = useFeatures();
  return useCallback((path: string) => displayPath(path, displayPathMappings), [displayPathMappings]);
}
