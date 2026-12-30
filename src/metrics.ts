import * as d3 from "d3-array";
import * as dsv from "d3-dsv";

const MINUTE_SECONDS = 60;
const HOUR_SECONDS = 60 * MINUTE_SECONDS;
const DAY_SECONDS = 24 * HOUR_SECONDS;
export const DAY_MS = DAY_SECONDS * 1000;
export const DEFAULT_DAYS = 30;
export const MAX_DAYS = 3650;

export class InconsistentCountsError extends Error {}
const pad = (value: number) => String(value).padStart(2, "0");

export function localDate(time: number) {
  const d = new Date(time);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function localTime(instant: string) {
  const d = new Date(instant);
  return `${localDate(d.getTime())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface Day {
  date: string;
  openIssues: number;
  openPRs: number;
  issuesOpened: number;
  prsOpened: number;
  prsClosedUnmerged: number;
  issueSeconds: number[];
  prSeconds: number[];
}

export interface Snapshot {
  repo: string;
  avatarUrl?: string;
  stars?: number;
  forks?: number;
  timeZone: string;
  fetchedAt: string;
  days: Day[];
}

/** Data of an single Issue or PR with Unix timestamps in milliseconds.  */
export interface Item {
  pr: boolean;
  created: number;
  closed: number | null;
  merged: number | null;
}

export function startOfRange(now: number, days: number) {
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS)
    throw new Error(`Days must be an integer between 1 and ${MAX_DAYS}.`);
  const start = new Date(now);
  start.setDate(start.getDate() - days + 1);
  return start.setHours(0, 0, 0, 0);
}

/** Clean and build data from raw data by local calendar day.  */
export function buildDays(
  start: number,
  count: number,
  openIssues: number,
  openPRs: number,
  items: Iterable<Item>,
): Day[] {
  const cursor = new Date(start);
  cursor.setHours(12, 0, 0, 0);
  const days: Day[] = Array.from({ length: count }, () => {
    const date = localDate(cursor.getTime());
    cursor.setDate(cursor.getDate() + 1);
    return {
      date,
      openIssues: 0,
      openPRs: 0,
      issuesOpened: 0,
      prsOpened: 0,
      prsClosedUnmerged: 0,
      issueSeconds: [],
      prSeconds: [],
    };
  });
  const byDate = new Map(days.map((day) => [day.date, day]));
  const bucket = (time: number) => (time < start ? undefined : byDate.get(localDate(time)));
  for (const item of items) {
    const first = bucket(item.created);
    if (first) first[item.pr ? "prsOpened" : "issuesOpened"]++;
    const end = item.merged ?? item.closed;
    if (end === null) continue;
    const last = bucket(end);
    if (!last) continue;
    const seconds = (end - item.created) / 1000;
    if (!item.pr) last.issueSeconds.push(seconds);
    else if (item.merged !== null) last.prSeconds.push(seconds);
    else last.prsClosedUnmerged++;
  }

  // Calculate the amount of open issues as Github API does not provide them directly.
  for (let i = days.length - 1; i >= 0; i--) {
    const day = days[i];
    if (openIssues < 0 || openPRs < 0)
      throw new InconsistentCountsError("Inconsistent open counts. Refresh to retry the query.");
    day.openIssues = openIssues;
    day.openPRs = openPRs;
    openIssues += day.issueSeconds.length - day.issuesOpened;
    openPRs += day.prSeconds.length + day.prsClosedUnmerged - day.prsOpened;
  }
  return days;
}

export function stats(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  return {
    count: sorted.length,
    mean: d3.mean(sorted) ?? null,
    p50: d3.quantileSorted(sorted, 0.5) ?? null,
    p90: d3.quantileSorted(sorted, 0.9) ?? null,
    p95: d3.quantileSorted(sorted, 0.95) ?? null,
  };
}

export interface ResolutionBin {
  label: string;
  issues: number;
  prs: number;
}

export function resolutionDistribution(days: Day[]): ResolutionBin[] {
  const bounds = [HOUR_SECONDS, DAY_SECONDS, 7 * DAY_SECONDS, 30 * DAY_SECONDS, 90 * DAY_SECONDS];
  const bins = [0, ...bounds].map((lower, i) => {
    const upper = bounds[i];
    let label;
    if (lower === 0) label = `< ${duration(upper)}`;
    else if (upper === undefined) label = `≥ ${duration(lower)}`;
    else label = `${duration(lower)} – ${duration(upper)}`;
    return { label, issues: 0, prs: 0 };
  });
  for (const { issueSeconds, prSeconds } of days) {
    for (const seconds of issueSeconds) bins[d3.bisectRight(bounds, seconds)].issues++;
    for (const seconds of prSeconds) bins[d3.bisectRight(bounds, seconds)].prs++;
  }
  return bins;
}

export function report(snapshot: Snapshot, range = snapshot.days.length) {
  const days = snapshot.days.slice(-range);
  const last = days.at(-1)!;
  const daily = days.map(({ issueSeconds, prSeconds, ...day }) => ({
    ...day,
    issuesClosed: issueSeconds.length,
    prsMerged: prSeconds.length,
    issueClose: stats(issueSeconds),
    prMerge: stats(prSeconds),
  }));
  const issueClose = stats(days.flatMap((d) => d.issueSeconds));
  const prMerge = stats(days.flatMap((d) => d.prSeconds));
  const prsClosedUnmerged = d3.sum(days, (d) => d.prsClosedUnmerged);
  const resolved = prMerge.count + prsClosedUnmerged;
  return {
    repo: snapshot.repo,
    fetchedAt: snapshot.fetchedAt,
    from: days[0].date,
    to: last.date,
    timeZone: snapshot.timeZone,
    durationUnit: "seconds",
    summary: {
      stars: snapshot.stars ?? null,
      forks: snapshot.forks ?? null,
      openIssues: last.openIssues,
      openPRs: last.openPRs,
      issuesOpened: d3.sum(days, (d) => d.issuesOpened),
      prsOpened: d3.sum(days, (d) => d.prsOpened),
      issuesClosed: issueClose.count,
      prsMerged: prMerge.count,
      prsClosedUnmerged,
      prMergeRate: resolved ? prMerge.count / resolved : null,
      issueClose,
      prMerge,
    },
    daily,
  };
}

export type Report = ReturnType<typeof report>;

export function csv({ daily }: Report) {
  const rows = daily.map(({ issueClose, prMerge, ...day }) => ({
    ...day,
    issueMeanSec: issueClose.mean,
    issueP50Sec: issueClose.p50,
    issueP90Sec: issueClose.p90,
    issueP95Sec: issueClose.p95,
    prMeanSec: prMerge.mean,
    prP50Sec: prMerge.p50,
    prP90Sec: prMerge.p90,
    prP95Sec: prMerge.p95,
  }));
  return dsv.csvFormat(rows) + "\n";
}

export function percent(rate: number | null) {
  return rate === null
    ? "-"
    : rate.toLocaleString("en-US", { style: "percent", maximumFractionDigits: 1 });
}

export function duration(seconds: number | null) {
  if (seconds == null) return "-";
  const rounded = (value: number) => Number(value.toFixed(1));
  if (seconds >= DAY_SECONDS) return `${rounded(seconds / DAY_SECONDS)}d`;
  if (seconds >= HOUR_SECONDS) return `${rounded(seconds / HOUR_SECONDS)}h`;
  if (seconds >= MINUTE_SECONDS) return `${rounded(seconds / MINUTE_SECONDS)}m`;
  return `${rounded(seconds)}s`;
}
