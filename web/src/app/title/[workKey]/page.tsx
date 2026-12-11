import { useParams, useSearchParams } from "react-router";
import { CollectionView } from "@/components/title/collection-view";
import { TitleDetail } from "@/components/title/title-detail";
import {
  readRememberedSeason,
  REMEMBERED_SEASON_COOKIE_NAME,
} from "@/lib/title/remembered-season";

/**
 * `/title/:workKey` — a page about a title, not a list of releases.
 *
 * The key is enough on its own whenever the work is in the local database. The
 * query string carries what a linking card already knew (`t` title, `y` year,
 * `type` media type) so a title we hold no row for still renders
 * with its real name instead of a heading reverse-engineered from a slug.
 *
 * The Next.js shell read the `tf_season` cookie server-side; here it is read
 * from `document.cookie`. The payload is still one client fetch in TitleDetail.
 */
export default function TitlePage() {
  const { workKey = "" } = useParams<{ workKey: string }>();
  const [sp] = useSearchParams();

  const rememberedSeason = readRememberedSeason(
    readCookie(REMEMBERED_SEASON_COOKIE_NAME),
    workKey,
  );

  // A franchise is a list of films, not a title: it has its own view instead of the work page.
  if (workKey.startsWith("tmdbcollection:"))
    return <CollectionView key={workKey} collectionId={workKey.slice("tmdbcollection:".length)} fallbackName={sp.get("t")} />;

  return (
    <TitleDetail
      // A different work is a different page: Next.js re-mounted the dynamic segment.
      key={workKey}
      workKey={workKey}
      title={sp.get("t")}
      year={intOrNull(sp.get("y"))}
      mediaType={sp.get("type")}
      legacySeason={intOrNull(sp.get("s"))}
      provider={sp.get("provider")}
      providerId={sp.get("providerId")}
      sourceType={sp.get("sourceType")}
      format={sp.get("format")}
      seriesHint={sp.get("series")}
      rememberedSeason={rememberedSeason}
    />
  );
}

function readCookie(name: string): string | null {
  for (const part of document.cookie.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).trim() !== name) continue;
    const raw = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

function intOrNull(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}
