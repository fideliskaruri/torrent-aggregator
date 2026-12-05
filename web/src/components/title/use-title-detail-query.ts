import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useApiQuery } from "@/hooks/use-api-query";
import { useCapabilities } from "@/lib/capabilities";
import { subscribeLiveEvents, useSseConnected } from "@/lib/live-events";
import { type TitleActionStatus } from "./title-actions";
import { type SeasonGrabStatus } from "./season-grab-state";
import { resolveInitialSeason, resolveSeasonOnPropsChange } from "./season-persistence";
import type {
  TitleDetailPayload,
  TitleEpisode,
  TitleExtrasPayload,
  TitleProgressPayload,
} from "./types";

import type { TitleDetailProps } from "./title-props";

import { buildDetailUrl, buildExtrasUrl, extrasDataIdentity, detailDataIdentity } from "./title-url";
import {
  readLegacySeasonFromLocation,
  readRememberedSeasonFromDocument,
  removeLegacySeasonFromLocation,
  writeRememberedSeasonCookie,
} from "./season-memory";
import { withCatalogDefaults } from "./title-payload";
import { titleNeedsTransferPoll, titleProgressHasActiveTransfer } from "./title-poll";

interface CachedSeasonDetail {
  episodes: TitleEpisode[];
  truncated: boolean;
}

export function useTitleDetailQuery(props: TitleDetailProps) {
  const caps = useCapabilities();
  const navigate = useNavigate();
  const [season, setSeason] = useState<number | null>(() =>
    resolveInitialSeason({
      legacySeason: props.legacySeason,
      rememberedSeason: props.rememberedSeason,
    }),
  );
  const [statuses, setStatuses] = useState<Record<string, TitleActionStatus>>({});
  const statusesRef = useRef(statuses);
  statusesRef.current = statuses;
  const [seasonStatuses, setSeasonStatuses] = useState<
    Record<string, SeasonGrabStatus>
  >({});
  const [findAnother, setFindAnother] = useState<{
    hash: string;
    label: string;
    season?: number;
    episode?: number | null;
    packed?: boolean;
  } | null>(null);
  const [findingAnother, setFindingAnother] = useState(false);
  const [transferPoll, setTransferPoll] = useState({ active: false, session: 0 });
  const [currentProgress, setCurrentProgress] = useState<{
    workKey: string;
    session: number;
    payload: TitleProgressPayload;
  } | null>(null);

  // Per-season client caches keyed by `${workKey}:${season}` so switching back is instant.
  const seasonExtrasCacheRef = useRef(new Map<string, TitleExtrasPayload>());
  const seasonDetailCacheRef = useRef(new Map<string, CachedSeasonDetail>());
  // Title-level extras (moreLikeThis, genres, status, runtimeMin, etc.) persist across season switches.
  const titleExtrasRef = useRef<{ workKey: string; payload: TitleExtrasPayload } | null>(null);

  const previousWorkKey = useRef(props.workKey);
  const manualSeasonSelection = useRef(false);
  useEffect(() => {
    const workKey = props.workKey;
    const workKeyChanged = workKey !== previousWorkKey.current;
    if (workKeyChanged) {
      manualSeasonSelection.current = false;
      setStatuses({});
      setSeasonStatuses({});
      setTransferPoll({ active: false, session: 0 });
      setCurrentProgress(null);
      setFindAnother(null);
      setFindingAnother(false);
      if (titleExtrasRef.current?.workKey !== workKey) {
        titleExtrasRef.current = null;
      }
    }
    const legacySeason = readLegacySeasonFromLocation();
    if (legacySeason != null) {
      writeRememberedSeasonCookie(workKey, legacySeason);
    }
    const cookieSeason = readRememberedSeasonFromDocument(workKey);
    setSeason((current) =>
      resolveSeasonOnPropsChange({
        previousWorkKey: previousWorkKey.current,
        workKey,
        legacySeason,
        rememberedSeason: props.rememberedSeason,
        cookieSeason,
        currentSeason: current,
        preserveCurrentSeason: manualSeasonSelection.current,
      }),
    );
    removeLegacySeasonFromLocation();
    previousWorkKey.current = workKey;
  }, [props.workKey, props.legacySeason, props.rememberedSeason]);

  const handleSeasonChange = useCallback(
    (nextSeason: number) => {
      manualSeasonSelection.current = true;
      setSeason(nextSeason);
      writeRememberedSeasonCookie(props.workKey, nextSeason);
    },
    [props.workKey],
  );

  const url = buildDetailUrl({ ...props, season });
  const startTransferPoll = useCallback(() => {
    setCurrentProgress(null);
    setTransferPoll((current) =>
      current.active ? current : { active: true, session: current.session + 1 },
    );
  }, []);
  const stopTransferPoll = useCallback(() => {
    setTransferPoll((current) => ({ ...current, active: false }));
  }, []);
  const {
    data: rawData,
    loading,
    refreshing,
    fetching,
    error,
    refetch,
    refetchWithGeneration,
    dataAttempt,
  } = useApiQuery<TitleDetailPayload>(url, {
    refreshMs: 0,
    select: withCatalogDefaults,
    dataIdentity: detailDataIdentity(url),
  });

  // Cache detail episodes per season so switching back to a visited season is instant.
  if (rawData?.known && rawData.season != null) {
    seasonDetailCacheRef.current.set(`${props.workKey}:${rawData.season}`, {
      episodes: rawData.episodes,
      truncated: rawData.episodesTruncated,
    });
  }

  const activeSeason = season ?? rawData?.season ?? null;

  // Serve cached detail episodes for the active season immediately when switching back.
  const data = useMemo<TitleDetailPayload | null>(() => {
    if (!rawData) return null;
    if (!rawData.isSeries || activeSeason == null || rawData.season === activeSeason) {
      return rawData;
    }
    const cached = seasonDetailCacheRef.current.get(`${props.workKey}:${activeSeason}`);
    if (!cached) return rawData;
    return {
      ...rawData,
      season: activeSeason,
      episodes: cached.episodes,
      episodesTruncated: cached.truncated,
    };
  }, [rawData, activeSeason, props.workKey]);

  useEffect(() => {
    if (titleNeedsTransferPoll(rawData)) startTransferPoll();
  }, [rawData, startTransferPoll]);

  const sseConnected = useSseConnected();
  const progressUrl = caps.canSeeTransfers && transferPoll.active
    ? `/api/title/${encodeURIComponent(props.workKey)}/progress?session=${transferPoll.session}`
    : null;
  const {
    data: progress,
    error: progressError,
    settled: progressSettled,
    refetch: refetchProgress,
  } = useApiQuery<TitleProgressPayload>(progressUrl, {
    refreshMs: transferPoll.active && !sseConnected ? 2_500 : 0,
    freshMs: 0,
  });
  useEffect(() => {
    if (!transferPoll.active) return;
    return subscribeLiveEvents((event) => {
      if (
        event.type === "downloads" ||
        (event.type === "title" && (!event.workKey || event.workKey.toLowerCase() === props.workKey.toLowerCase()))
      ) {
        refetchProgress();
      }
    });
  }, [transferPoll.active, props.workKey, refetchProgress]);
  useEffect(() => {
    if (!progressSettled || progressError || !progress) return;
    setCurrentProgress({
      workKey: props.workKey,
      session: transferPoll.session,
      payload: progress,
    });
  }, [
    progress,
    progressError,
    progressSettled,
    props.workKey,
    transferPoll.session,
  ]);
  const visibleProgress =
    currentProgress?.workKey === props.workKey &&
    currentProgress.session === transferPoll.session
      ? currentProgress.payload
      : null;
  useEffect(() => {
    if (!transferPoll.active || !visibleProgress) return;
    if (titleProgressHasActiveTransfer(visibleProgress)) return;

    stopTransferPoll();
    void refetch();
  }, [
    refetch,
    stopTransferPoll,
    transferPoll.active,
    visibleProgress,
  ]);

  // Fetch /extras in parallel with /title/{workKey} instead of waiting for detail to settle.
  // Stop if detail settles as unknown.
  const extrasUrl =
    rawData && !rawData.known ? null : buildExtrasUrl(props, season);
  const extrasIdentity = extrasDataIdentity(extrasUrl);
  const {
    data: rawExtras,
    loading: extrasLoading,
    refreshing: extrasRefreshing,
    fetching: extrasFetching,
    error: extrasError,
    settled: extrasSettled,
    refetch: refetchExtras,
  } = useApiQuery<TitleExtrasPayload>(extrasUrl, {
    dataIdentity: extrasIdentity,
  });

  if (rawExtras && rawExtras.workKey === props.workKey) {
    titleExtrasRef.current = { workKey: props.workKey, payload: rawExtras };
    if (rawExtras.season != null) {
      seasonExtrasCacheRef.current.set(`${props.workKey}:${rawExtras.season}`, rawExtras);
    }
  }

  // Merge cached per-season episodes with preserved title-level extras so switching seasons
  // never blanks "More like this" or shows a skeleton for an already-visited season.
  const extras = useMemo<TitleExtrasPayload | null>(() => {
    const cachedSeason =
      activeSeason != null
        ? seasonExtrasCacheRef.current.get(`${props.workKey}:${activeSeason}`) ?? null
        : null;
    if (rawExtras && rawExtras.season === activeSeason) {
      return rawExtras;
    }
    if (cachedSeason) {
      const base =
        rawExtras ??
        (titleExtrasRef.current?.workKey === props.workKey
          ? titleExtrasRef.current.payload
          : null);
      return base
        ? {
            ...base,
            season: cachedSeason.season,
            episodes: cachedSeason.episodes,
          }
        : cachedSeason;
    }
    if (rawExtras) return rawExtras;
    return titleExtrasRef.current?.workKey === props.workKey
      ? titleExtrasRef.current.payload
      : null;
  }, [rawExtras, activeSeason, props.workKey]);

  const statusFor = useCallback(
    (key: string): TitleActionStatus => statusesRef.current[key] ?? "idle",
    [],
  );

  return {
    props, caps, navigate, season, setSeason, statuses, setStatuses, seasonStatuses, setSeasonStatuses, dataAttempt, refetchWithGeneration,
    findAnother, setFindAnother, findingAnother, setFindingAnother,
    handleSeasonChange, data, loading, refreshing, fetching, error, refetch, visibleProgress,
    extras, extrasLoading, extrasRefreshing, extrasFetching, extrasError, extrasSettled, activeSeason, refetchExtras, statusFor,
    startTransferPoll,
  };
}
