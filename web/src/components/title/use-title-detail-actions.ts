import { useCallback,useLayoutEffect,useRef } from "react";
import { toast } from "@/lib/toast";
import { useDownloadSetup } from "@/components/setup/download-setup";
import { shouldRunTitleAction,type TitleAction } from "./title-actions";
import { postAcquisition } from "./title-action-request";

import { useTitleDetailQuery } from "./use-title-detail-query";
import { followResolvedWorkKey } from "./title-url";

type TitleDetailQuery = ReturnType<typeof useTitleDetailQuery>;

export function useTitleDetailActions(query: TitleDetailQuery) {
  const { props, caps, refetchWithGeneration, navigate, statusFor, startTransferPoll, setStatuses } = query;
  const { ensureDownloadSetup } = useDownloadSetup();
  const spentRemoteActions = useRef(new Set<string>());
  const acknowledged = useRef(new Map<string, { workKey: string; attempt: number }>());
  useLayoutEffect(() => {
    const ready: string[] = [];
    for (const [key, entry] of acknowledged.current) {
      if (entry.workKey !== props.workKey || query.dataAttempt >= entry.attempt) {
        acknowledged.current.delete(key);
        spentRemoteActions.current.delete(`${entry.workKey}:${key}`);
        if (entry.workKey === props.workKey) ready.push(key);
      }
    }
    if (ready.length) setStatuses(current => {
      const next = { ...current };
      for (const key of ready) if (next[key] === "done") delete next[key];
      return next;
    });
  }, [props.workKey, query.dataAttempt, setStatuses]);
  const actionDeps = useRef({ props, caps, statusFor, refetchWithGeneration, navigate, ensureDownloadSetup });
  useLayoutEffect(() => {
    actionDeps.current = { props, caps, statusFor, refetchWithGeneration, navigate, ensureDownloadSetup };
  });

  const runAction = useCallback(
    async (
      action: TitleAction,
      key: string,
      label: string,
      resolution?: number,
    ) => {
      const { props, caps, statusFor, refetchWithGeneration, navigate, ensureDownloadSetup } = actionDeps.current;
      if (!shouldRunTitleAction(statusFor(key))) return;
      const scopedKey = `${props.workKey}:${key}`;
      if (spentRemoteActions.current.has(scopedKey)) return;
      spentRemoteActions.current.add(scopedKey);

      setStatuses((prev) => ({ ...prev, [key]: "pending" }));
      try {
        if (caps.canDownload && !(await ensureDownloadSetup())) {
          spentRemoteActions.current.delete(scopedKey);
          setStatuses((prev) => ({ ...prev, [key]: "idle" }));
          return;
        }
        if (actionDeps.current.props.workKey !== props.workKey) { spentRemoteActions.current.delete(scopedKey); return; }
        const body = await postAcquisition(props.workKey, {
          scope:
            action.season != null && action.episode != null
              ? "episode"
              : "title",
          season: action.season,
          episode: action.episode,
          title: props.title ?? null,
          mediaType: props.mediaType ?? null,
          year: props.year ?? null,
          provider: props.provider ?? null,
          providerId: props.providerId ?? null,
          sourceType: props.sourceType ?? null,
          format: props.format ?? null,
          ...(resolution != null ? { preferredResolution: resolution } : {}),
        });
        if (actionDeps.current.props.workKey !== props.workKey) { spentRemoteActions.current.delete(scopedKey); return; }
        acknowledged.current.set(key, { workKey: props.workKey, attempt: refetchWithGeneration() });
        startTransferPoll();
        setStatuses((prev) => ({ ...prev, [key]: "done" }));
        toast.success(body.message || `Looking for ${label}.`);
        followResolvedWorkKey(navigate, props.workKey, body.workKey);
      } catch (err) {
        spentRemoteActions.current.delete(scopedKey);
        if (actionDeps.current.props.workKey !== props.workKey) return;
        setStatuses((prev) => ({ ...prev, [key]: "error" }));
        toast.error(err instanceof Error ? err.message : `Could not get ${label}. Try again.`);
      }
    },
    [startTransferPoll],
  );

  return { runAction };
}
