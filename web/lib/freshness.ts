/**
 * One freshness rule for every page and the OG image:
 *   under 2 h old  -> "Live · updated X min ago"
 *   older          -> "Last updated X h ago" (shown in amber)
 *   no data        -> "Waiting for the next update"
 */

export const LIVE_FOR_MS = 2 * 60 * 60 * 1000;

export type FreshnessState = "live" | "stale" | "empty";

export interface Freshness {
  state: FreshnessState;
  label: string;
}

export function getFreshness(
  updatedAt: string | number | Date | null | undefined,
  now: number = Date.now()
): Freshness {
  if (updatedAt == null) return { state: "empty", label: "Waiting for the next update" };
  const ageMs = Math.max(0, now - new Date(updatedAt).getTime());
  if (ageMs < LIVE_FOR_MS) {
    const minutes = Math.floor(ageMs / 60_000);
    return { state: "live", label: minutes < 1 ? "Live · updated just now" : `Live · updated ${minutes} min ago` };
  }
  const hours = Math.floor(ageMs / 3_600_000);
  return {
    state: "stale",
    label: hours >= 48 ? `Last updated ${Math.floor(hours / 24)} days ago` : `Last updated ${hours} h ago`,
  };
}

/** "10am" in Melbourne time, for labelling the hour a count belongs to. */
export function melbourneHourLabel(iso: string): string {
  return new Date(iso)
    .toLocaleTimeString("en-AU", { hour: "numeric", hour12: true, timeZone: "Australia/Melbourne" })
    .replace(/\s/g, "")
    .toLowerCase();
}

/**
 * When the server is building this page. Reading the clock is deliberate:
 * pages are regenerated at most hourly, and the browser re-checks freshness
 * against its own clock (see useFreshness).
 */
export function buildTime(): { now: number; renderedAt: string } {
  const now = Date.now();
  return { now, renderedAt: new Date(now).toISOString() };
}

/**
 * The headline when the newest counts are from an hour that ended over LIVE_FOR_MS
 * ago, or null while they are current. The stored sentence ("Melbourne's CBD is
 * 11% quieter...") reads as now; during an outage of the city's feed (from 12 Dec
 * 2026) it stayed up for days, so it is replaced by one that says when the figures
 * are from.
 */
export function staleHeadline(hourIso: string | null | undefined, now: number): string | null {
  if (!hourIso) return null;
  const start = Date.parse(hourIso);
  if (Number.isNaN(start) || now - (start + 3_600_000) < LIVE_FOR_MS) return null;
  const day = new Date(start).toLocaleDateString("en-AU", {
    weekday: "long",
    day: "numeric",
    month: "short",
    timeZone: "Australia/Melbourne",
  });
  return `The city's sensors haven't sent new counts since ${day.replace(",", "")}, ${melbourneHourLabel(hourIso)}. The figures below are from that hour.`;
}

/**
 * When the newest counts are as of: the end of their hour, or the time they were
 * written if that is earlier. Normally the two are minutes apart; when the city's
 * feed freezes, the pipeline keeps re-writing the same old hour, and only the
 * hour says how old the figures really are.
 */
export function countsAsOf(hourIso: string | null | undefined, writtenAt: Date | null | undefined): string | null {
  const ends = hourIso ? Date.parse(hourIso) + 3_600_000 : NaN;
  if (!writtenAt) return Number.isNaN(ends) ? null : new Date(ends).toISOString();
  return Number.isNaN(ends) ? writtenAt.toISOString() : new Date(Math.min(ends, writtenAt.getTime())).toISOString();
}
