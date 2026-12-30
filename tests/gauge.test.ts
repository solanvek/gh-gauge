import assert from "node:assert/strict";
import { test, vi } from "vite-plus/test";
import * as dsv from "d3-dsv";
import { getViewer, InvalidTokenError, loadRepo, parseRepo, searchRepos } from "../src/github.ts";
import {
  buildDays,
  csv,
  DAY_MS,
  duration,
  type Item,
  percent,
  report,
  resolutionDistribution,
  startOfRange,
  stats,
} from "../src/metrics.ts";
import { emptyRepo, graphql, page, requestUrl } from "./fixtures/github.ts";

const start = new Date(2025, 11, 31).getTime();
const items: Item[] = [
  { pr: false, created: start - DAY_MS, closed: start, merged: null },
  { pr: false, created: start, closed: null, merged: null },
  { pr: false, created: start + DAY_MS, closed: start + DAY_MS + 1000, merged: null },
  { pr: true, created: start, closed: start + DAY_MS + 1000, merged: start + DAY_MS },
  { pr: true, created: start - DAY_MS, closed: start + DAY_MS, merged: null },
  { pr: true, created: start + DAY_MS, closed: null, merged: null },
];
const snapshot = {
  repo: "a/b",
  fetchedAt: new Date(2026, 0, 1, 12).toISOString(),
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  days: buildDays(start, 2, 10, 3, items),
};

test("the report reconstructs daily backlogs and counts across a year boundary", () => {
  const { daily, summary } = report(snapshot);
  const [yesterday, today] = daily;
  assert.partialDeepStrictEqual(yesterday, { date: "2025-12-31", openIssues: 10, openPRs: 4 });
  assert.partialDeepStrictEqual(today, { date: "2026-01-01", openIssues: 10, openPRs: 3 });
  assert.equal(summary.issuesClosed, 2);
  assert.equal(summary.prsMerged, 1);
  assert.equal(summary.prsClosedUnmerged, 1);
  assert.equal(summary.prMerge.mean, 86400);
  assert.equal(report(snapshot, 1).summary.issuesClosed, 1);
});

test("resolution bins include their lower bound", () => {
  const hour = 3600;
  const day = 24 * hour;
  const bins = resolutionDistribution([
    { ...snapshot.days[0], issueSeconds: [0, hour - 1, hour, day], prSeconds: [90 * day] },
    { ...snapshot.days[1], issueSeconds: [7 * day, 30 * day, 90 * day], prSeconds: [day - 1] },
  ]);
  const issues = bins.map((bin) => bin.issues);
  const prs = bins.map((bin) => bin.prs);
  assert.deepEqual(issues, [2, 1, 1, 1, 1, 1]);
  assert.deepEqual(prs, [0, 1, 0, 0, 0, 1]);
});

test("merge rate only considers completed PRs", () => {
  const [yesterday, today] = snapshot.days;
  const days = [yesterday, { ...today, prsClosedUnmerged: 2 }];
  const rate = report({ ...snapshot, days }).summary.prMergeRate;
  assert.equal(rate, 1 / 3);
  assert.equal(percent(rate), "33.3%");
});

test("a quiet week shows empty time bands and no merge rate", () => {
  const days = buildDays(start, 7, 0, 0, []);
  assert.equal(report({ ...snapshot, days }).summary.prMergeRate, null);
  const bins = resolutionDistribution(days);
  assert.equal(bins.length, 6);
  for (const bin of bins) {
    assert.equal(bin.issues, 0);
    assert.equal(bin.prs, 0);
  }
});

test("daylight saving changes elapsed hours but keeps local dates", () => {
  vi.stubEnv("TZ", "America/New_York");
  const created = new Date(2026, 2, 8).getTime();
  const closed = new Date(2026, 2, 9).getTime();
  assert.equal(startOfRange(closed, 2), created);
  const days = buildDays(created, 2, 0, 0, [{ pr: false, created, closed, merged: null }]);
  assert.equal(days[1].date, "2026-03-09");
  assert.deepEqual(days[1].issueSeconds, [23 * 3600]);
});

test("duration statistics pool samples and preserve zeroes", () => {
  assert.equal(stats([]).mean, null);
  assert.deepEqual(stats([100, 0]), { count: 2, mean: 50, p50: 50, p90: 90, p95: 95 });
  const days = snapshot.days.map((day, i) => ({ ...day, issueSeconds: i ? [0, 0, 0] : [100] }));
  const { issueClose } = report({ ...snapshot, days }).summary;
  assert.equal(issueClose.mean, 25);
  assert.equal(issueClose.p50, 0);
  assert.equal(duration(null), "-");
  assert.equal(duration(0), "0s");
});

test("CSV exports daily counts and leaves missing durations blank", () => {
  const days = [snapshot.days[0], { ...snapshot.days[1], prSeconds: [0, 100] }];
  const [first, second] = dsv.csvParse(csv(report({ ...snapshot, days })));
  assert.equal(first.date, "2025-12-31");
  assert.equal(first.issueP50Sec, "86400");
  assert.equal(first.prMeanSec, "");
  assert.equal(second.prsMerged, "2");
  assert.equal(second.prP95Sec, "95");
});

test("repository links and clone URLs resolve to the same GitHub repository", () => {
  for (const input of [
    " vitejs/vite ",
    "https://github.com/vitejs/vite.git/",
    "https://github.com/vitejs/vite/issues/123",
    "https://github.com/vitejs/vite/pull/456",
    "https://github.com/vitejs/vite/tree/main",
    "https://github.com/vitejs/vite/blob/main/README.md#L10",
    "git@github.com:vitejs/vite.git",
  ]) {
    assert.equal(parseRepo(input), "vitejs/vite");
  }
});

test("repository input rejects incomplete paths and other hosts", () => {
  assert.throws(() => parseRepo("vite"));
  assert.throws(() => parseRepo("owner/repo/issues"));
  assert.throws(() => parseRepo("https://example.org/owner/repo"));
  assert.throws(() => parseRepo("https://gist.github.com/owner/id"));
});

test("viewer checks distinguish expired credentials from rate limits", async () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  fetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
  await assert.rejects(getViewer("test"), InvalidTokenError);
  fetch.mockResolvedValueOnce(new Response(null, { status: 429 }));
  await assert.rejects(getViewer("test"), /rate limit/);
});

test("an expired token triggers the logout callback and an anonymous retry", async () => {
  const onInvalidToken = vi.fn();
  const request: typeof fetch = async (url, init) => {
    if (new Headers(init?.headers).has("authorization")) return new Response(null, { status: 401 });
    return Response.json(requestUrl(url).pathname.endsWith("/issues") ? [] : emptyRepo);
  };
  const result = await loadRepo("a/b", 7, { request, token: "expired", onInvalidToken });
  assert.equal(result.repo, "a/b");
  assert.equal(onInvalidToken.mock.calls.length, 1);
});

test("suggestions search by name and optional owner", async () => {
  const queries: (string | null)[] = [];
  const request: typeof fetch = async (url) => {
    queries.push(requestUrl(url).searchParams.get("q"));
    return Response.json({ items: [{ full_name: "vitejs/vite", stargazers_count: 42 }] });
  };
  const [match] = await searchRepos("vite", { request });
  assert.equal(match.repo, "vitejs/vite");
  assert.equal(match.stars, 42);
  await searchRepos("vitejs/vi", { request });
  await searchRepos("vitejs/", { request });
  await searchRepos("v", { request });
  await searchRepos("https://github.com/vitejs/vite", { request });
  assert.deepEqual(queries, ["vite in:name", "user:vitejs vi in:name", "user:vitejs"]);
});

test("REST fallback follows pagination and counts each issue once", async () => {
  const created = new Date(Date.now() - DAY_MS).toISOString();
  const closed = new Date().toISOString();
  const issue = { number: 1, created_at: created, updated_at: closed, closed_at: closed };
  const request: typeof fetch = async (url) => {
    const { pathname } = requestUrl(url);
    switch (pathname) {
      case "/repos/a/b":
        return Response.json({ ...emptyRepo, open_issues_count: 5, stargazers_count: 42 });
      case "/repos/a/b/pulls":
        return Response.json([{}], {
          headers: { link: '<https://api.github.com/repos/a/b/pulls?page=3>; rel="last"' },
        });
      case "/graphql":
        return Response.json({ errors: [{ message: "Resource not accessible" }] });
      case "/repos/a/b/issues":
        return Response.json([issue], {
          headers: { link: '<https://api.github.com/next?after=abc>; rel="next"' },
        });
      case "/next":
        return Response.json([
          { ...issue, number: 2, pull_request: { merged_at: closed } },
          { ...issue, updated_at: created, closed_at: null },
        ]);
      default:
        throw new Error(`Unexpected request to ${pathname}`);
    }
  };
  const { summary } = report(await loadRepo("a/b", 7, { request, token: "test" }));
  assert.partialDeepStrictEqual(summary, { stars: 42, openIssues: 2, openPRs: 3 });
  assert.partialDeepStrictEqual(summary, { issuesOpened: 1, issuesClosed: 1, prsMerged: 1 });
});

test("GraphQL keeps paging PRs after the last issue and includes midnight merges", async () => {
  vi.spyOn(Date, "now").mockReturnValue(new Date(2026, 0, 8, 12).getTime());
  const createdAt = new Date(2026, 0, 1, 23).toISOString();
  const closedAt = new Date(2026, 0, 2).toISOString();
  const row = { createdAt, closedAt, updatedAt: closedAt };
  const request: typeof fetch = async (url, init) => {
    if (requestUrl(url).pathname !== "/graphql") return Response.json(emptyRepo);
    const { variables } = await new Request(url, init).json();
    if (variables.prCursor === "next") {
      return graphql({ pullRequests: page([{ ...row, number: 3, mergedAt: closedAt }]) });
    }
    return graphql({
      issues: page([{ ...row, number: 1 }]),
      pullRequests: page([{ ...row, number: 2, mergedAt: null }], "next"),
    });
  };
  const { daily } = report(await loadRepo("a/b", 7, { request, token: "test" }));
  assert.partialDeepStrictEqual(daily[0], { issuesClosed: 1, prsMerged: 1, prsClosedUnmerged: 1 });
  assert.equal(daily[0].prMerge.p50, 3600);
});

function paginatedRequest(
  nextPage: typeof fetch,
  next = "https://api.github.com/next?after=abc",
): typeof fetch {
  return async (url, init) => {
    const target = requestUrl(url);
    if (target.href === next) return nextPage(url, init);
    if (target.pathname === "/repos/a/b") return Response.json(emptyRepo);
    if (target.pathname === "/graphql")
      return Response.json({ message: "Resource not accessible" }, { status: 403 });
    if (target.pathname === "/repos/a/b/issues")
      return Response.json([], { headers: { link: `<${next}>; rel="next"` } });
    throw new Error(`Unexpected request to ${target.href}`);
  };
}

test("pagination never forwards the token to a different origin", async () => {
  const external = vi.fn(async () => Response.json([]));
  const request = paginatedRequest(external, "https://example.org/x?page=2");
  await assert.rejects(
    loadRepo("a/b", 7, { request, token: "test" }),
    /Unexpected GitHub API origin/,
  );
  assert.equal(external.mock.calls.length, 0);
});

test("cancelling a query aborts an in-flight cursor page", async () => {
  const controller = new AbortController();
  let pageSignal: AbortSignal | null | undefined;
  const request = paginatedRequest(async (_, init) => {
    pageSignal = init?.signal;
    controller.abort();
    return Response.json([]);
  });
  await assert.rejects(loadRepo("a/b", 7, { request, signal: controller.signal }), {
    name: "AbortError",
  });
  assert.ok(pageSignal?.aborted);
});
