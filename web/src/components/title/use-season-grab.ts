import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { toast } from "@/lib/toast";
import { useDownloadSetup } from "@/components/setup/download-setup";
import { postAcquisition } from "./title-action-request";
import { seasonGrabKey, type SeasonGrabStatus } from "./season-grab-state";
import { useTitleDetailQuery } from "./use-title-detail-query";
import { followResolvedWorkKey } from "./title-url";

type TitleDetailQuery = ReturnType<typeof useTitleDetailQuery>;

export function useSeasonGrab(query: TitleDetailQuery) {
  const { props, navigate, refetchWithGeneration, setSeasonStatuses, seasonStatuses, startTransferPoll } = query;
  const { ensureDownloadSetup } = useDownloadSetup();
  const inFlight = useRef(new Set<string>());
  const [allSeasonsGrabbing, setAllSeasonsGrabbing] = useState(false);
  const allSeasonsInFlight = useRef(false);
  const currentWork = useRef(props.workKey);
  const acknowledged = useRef(new Map<string, { workKey: string; attempt: number }>());
  useLayoutEffect(() => {
    currentWork.current = props.workKey;
    allSeasonsInFlight.current = false;
    setAllSeasonsGrabbing(false);
  }, [props.workKey]);
  useLayoutEffect(() => {
    const ready: string[] = [];
    for (const [key, entry] of acknowledged.current) {
      if (entry.workKey !== props.workKey || query.dataAttempt >= entry.attempt) {
        acknowledged.current.delete(key);
        if (entry.workKey === props.workKey) ready.push(key);
      }
    }
    if (ready.length) setSeasonStatuses(current => {
      const next = { ...current };
      for (const key of ready) if (next[key]?.status === "done") delete next[key];
      return next;
    });
  }, [props.workKey, query.dataAttempt, setSeasonStatuses]);
  const seasonStatusFor = useCallback(
    (season: number): SeasonGrabStatus =>
      seasonStatuses[seasonGrabKey(season)] ?? { status: "idle" },
    [seasonStatuses],
  );
  const runSeasonGrab = useCallback(
    async (season: number, resolution?: number) => {
      const key = seasonGrabKey(season);
      const scopedKey = `${props.workKey}:${key}`;
      const status = seasonStatusFor(season).status;
      if ((status !== "idle" && status !== "error") || inFlight.current.has(scopedKey)) return;
      inFlight.current.add(scopedKey);
      setSeasonStatuses((current) => ({ ...current, [key]: { status: "pending" } }));
      try {
        if (!(await ensureDownloadSetup())) {
          setSeasonStatuses((current) => ({ ...current, [key]: { status: "idle" } }));
          return;
        }
        if (currentWork.current !== props.workKey) return;
        const result = await postAcquisition(props.workKey, {
          scope: "season",
          season,
          ...(resolution != null ? { preferredResolution: resolution } : {}),
        });
        if (currentWork.current !== props.workKey) return;
        acknowledged.current.set(key, { workKey: props.workKey, attempt: refetchWithGeneration() });
        setSeasonStatuses((current) => ({ ...current, [key]: { status: "done" } }));
        toast.success(result.message || `Season ${season} queued.`);
        startTransferPoll();
        followResolvedWorkKey(navigate, props.workKey, result.workKey);
      } catch (error) {
        if (currentWork.current !== props.workKey) return;
        setSeasonStatuses((current) => ({
          ...current,
          [key]: {
            status: "error",
            message: error instanceof Error ? error.message : "Could not queue this season. Try again.",
          },
        }));
        toast.error(error instanceof Error ? error.message : "Could not queue this season. Try again.");
      } finally {
        inFlight.current.delete(scopedKey);
      }
    },
    [ensureDownloadSetup, navigate, props.workKey, refetchWithGeneration, seasonStatusFor, setSeasonStatuses, startTransferPoll],
  );

  const runAllSeasonsGrab = useCallback(
    async (seasons: number[], resolution?: number) => {
      const targets = seasons.filter((s) => Number.isInteger(s) && s >= 1);
      if (targets.length === 0 || allSeasonsInFlight.current) return;
      allSeasonsInFlight.current = true;
      setAllSeasonsGrabbing(true);
      try {
        if (!(await ensureDownloadSetup())) return;
        if (currentWork.current !== props.workKey) return;
        for (const s of targets) {
          setSeasonStatuses((current) => ({
            ...current,
            [seasonGrabKey(s)]: { status: "pending" },
          }));
        }
        let queued = 0;
        let failed = 0;
        let resolvedWorkKey: string | null | undefined = null;
        for (const s of targets) {
          if (currentWork.current !== props.workKey) return;
          const key = seasonGrabKey(s);
          try {
            const result = await postAcquisition(props.workKey, {
              scope: "season",
              season: s,
              ...(resolution != null ? { preferredResolution: resolution } : {}),
            });
            if (currentWork.current !== props.workKey) return;
            queued++;
            resolvedWorkKey = resolvedWorkKey ?? result.workKey;
            setSeasonStatuses((current) => ({ ...current, [key]: { status: "done" } }));
          } catch (error) {
            failed++;
            if (currentWork.current !== props.workKey) return;
            setSeasonStatuses((current) => ({
              ...current,
              [key]: {
                status: "error",
                message: error instanceof Error ? error.message : "Could not queue this season.",
              },
            }));
          }
        }
        if (currentWork.current !== props.workKey) return;
        if (queued > 0) {
          const gen = refetchWithGeneration();
          for (const s of targets) {
            acknowledged.current.set(seasonGrabKey(s), { workKey: props.workKey, attempt: gen });
          }
          startTransferPoll();
          toast.success(
            failed > 0
              ? `Queued ${queued} of ${targets.length} seasons (${failed} failed).`
              : `Queued ${queued} season${queued === 1 ? "" : "s"}.`,
          );
          followResolvedWorkKey(navigate, props.workKey, resolvedWorkKey);
        } else if (failed > 0) {
          toast.error("Could not queue seasons. Try again.");
        }
      } finally {
        allSeasonsInFlight.current = false;
        if (currentWork.current === props.workKey) setAllSeasonsGrabbing(false);
      }
    },
    [ensureDownloadSetup, navigate, props.workKey, refetchWithGeneration, setSeasonStatuses, startTransferPoll],
  );

  return { seasonStatusFor, runSeasonGrab, runAllSeasonsGrab, allSeasonsGrabbing };
}
