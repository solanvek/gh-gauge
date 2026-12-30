import * as idb from "idb-keyval";
import { type Options, type RepoData, syncRepo, toSnapshot } from "../github.ts";
import { localDate, type Snapshot, startOfRange } from "../metrics.ts";

const repos = idb.createStore("gh-gauge", "repositories");
const freshFor = 15 * 60_000;

export function isFresh(snapshot: Snapshot) {
  const now = Date.now();
  const age = now - Date.parse(snapshot.fetchedAt);
  return (
    age >= 0 &&
    age < freshFor &&
    snapshot.days.at(-1)?.date === localDate(now) &&
    snapshot.timeZone === Intl.DateTimeFormat().resolvedOptions().timeZone
  );
}

async function read(slug: string, days: number, refresh: boolean) {
  try {
    const data = await idb.get<RepoData>(slug.toLowerCase(), repos);
    if (
      !data?.isPublic ||
      data.repo.toLowerCase() !== slug.toLowerCase() ||
      !Number.isFinite(data.start) ||
      !(data.items instanceof Map)
    )
      return;
    if (refresh || data.span < days || data.start > startOfRange(data.fetchedAt, days))
      return { data };

    const full = data.start <= startOfRange(data.fetchedAt, data.span);
    return { data, snapshot: toSnapshot(data, full ? data.span : days) };
  } catch {
    return;
  }
}

async function save(data: RepoData, signal?: AbortSignal) {
  const key = data.repo.toLowerCase();
  if (!data.isPublic) return idb.del(key, repos);
  await idb.update<RepoData>(
    key,
    (current) => {
      signal?.throwIfAborted();
      return current && current.fetchedAt > data.fetchedAt ? current : data;
    },
    repos,
  );
}

export async function loadCachedRepo(
  slug: string,
  days: number,
  options: Options & {
    refresh: boolean;
    onSnapshot: (snapshot: Snapshot) => void;
  },
) {
  const { signal, refresh, onSnapshot } = options;
  const previous = await read(slug, days, refresh);
  signal?.throwIfAborted();
  if (previous?.snapshot) {
    onSnapshot(previous.snapshot);
    if (isFresh(previous.snapshot)) return;
  }

  const { data, snapshot } = await syncRepo(slug, days, options, previous?.data);
  signal?.throwIfAborted();
  await save(data, signal).catch(() => {});
  signal?.throwIfAborted();
  onSnapshot(snapshot);
}
