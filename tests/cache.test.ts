import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test, vi } from "vite-plus/test";
import * as idb from "idb-keyval";
import { DAY_MS, report, type Snapshot } from "../src/metrics.ts";
import { loadCachedRepo } from "../src/web/cache.ts";
import { emptyRepo, requestUrl } from "./fixtures/github.ts";

const store = idb.createStore("gh-gauge", "repositories");
const now = new Date(2026, 2, 16, 12).getTime();
const at = (days: number) => new Date(now + days * DAY_MS).toISOString();

beforeEach(() => idb.clear(store));

function fixture() {
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  const meta = { ...emptyRepo, id: 1, private: false, stargazers_count: 0 };
  const recent = { number: 1, created_at: at(-4), closed_at: at(-2), updated_at: at(-2) };
  const older = { number: 2, created_at: at(-20), closed_at: at(-15), updated_at: at(-15) };
  const issues = [recent, older];
  const downloaded: number[] = [];
  const views: Snapshot[] = [];
  const request = vi.fn<typeof fetch>(async (url) => {
    const { pathname, searchParams } = requestUrl(url);
    if (pathname === "/repos/a/b") return Response.json(meta);
    if (pathname !== "/repos/a/b/issues") throw new Error(`Unexpected request to ${pathname}`);
    const since = Date.parse(searchParams.get("since")!);
    const rows = issues.filter((issue) => Date.parse(issue.updated_at) > since);
    downloaded.push(...rows.map((issue) => issue.number));
    if (searchParams.get("direction") === "asc") rows.reverse();
    return Response.json(rows);
  });

  async function load(days = 7, refresh = false) {
    views.length = 0;
    downloaded.length = 0;
    request.mockClear();
    await loadCachedRepo("a/b", days, {
      request,
      refresh,
      onSnapshot: (snapshot) => views.push(snapshot),
    });
    return views.at(-1)!;
  }
  return { load, clock, meta, issues, request, views, downloaded };
}

test("a shorter range reuses fresh data and refreshes after 15 minutes", async () => {
  const { load, clock, request, views, meta } = fixture();
  const first = await load(30);
  assert.deepEqual(await load(7), first);
  assert.equal(request.mock.calls.length, 0);

  clock.mockReturnValue(now + 15 * 60_000);
  meta.stargazers_count = 42;
  const latest = await load(7);
  assert.equal(latest.stars, 42);
  assert.deepEqual(views, [first, latest]);
});

test("manual refresh adds new issues without downloading old ones again", async () => {
  const { load, issues, downloaded, views } = fixture();
  await load();
  const added = { number: 3, created_at: at(0), closed_at: at(0), updated_at: at(0) };
  issues.unshift(added);
  const latest = await load(7, true);
  assert.equal(report(latest).summary.issuesClosed, 2);
  assert.deepEqual(views, [latest]);
  assert.deepEqual(downloaded, [added.number]);
});

test("expanding the range includes older issues", async () => {
  const { load } = fixture();
  assert.equal(report(await load(7)).summary.issuesClosed, 1);
  assert.equal(report(await load(30)).summary.issuesClosed, 2);
});

test("rate limiting leaves the cached report available", async () => {
  const { load, clock, request, views } = fixture();
  const first = await load();
  const saved = await idb.get("a/b", store);
  clock.mockReturnValue(now + 20 * 60_000);
  request.mockResolvedValueOnce(new Response(null, { status: 429 }));
  await assert.rejects(load(), /rate limit/);
  assert.deepEqual(views, [first]);
  assert.deepEqual(await idb.get("a/b", store), saved);
});

test("local midnight starts a new reporting day even with a fresh cache", async () => {
  const { load, clock } = fixture();
  const midnight = new Date(2026, 2, 17).getTime();
  clock.mockReturnValue(midnight - 1000);
  await load();
  clock.mockReturnValue(midnight);
  assert.equal((await load()).days.at(-1)?.date, "2026-03-17");
});

test("the weekly refresh removes deleted issues", async () => {
  const { load, issues, clock } = fixture();
  await load(30);
  issues.pop();
  clock.mockReturnValue(now + 6 * DAY_MS);
  assert.equal(report(await load(30)).summary.issuesClosed, 2);
  clock.mockReturnValue(now + 7 * DAY_MS);
  assert.equal(report(await load(30)).summary.issuesClosed, 1);
});

test("a repository that becomes private is removed from storage", async () => {
  const { load, meta } = fixture();
  await load();
  assert.ok(await idb.get("a/b", store));
  meta.private = true;
  await load(7, true);
  assert.equal(await idb.get("a/b", store), undefined);
});
