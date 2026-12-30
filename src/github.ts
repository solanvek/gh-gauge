import { Octokit } from "@octokit/core";
import { paginateRest } from "@octokit/plugin-paginate-rest";
import * as link from "@web3-storage/parse-link-header";
import * as es from "es-toolkit";
import parseGitUrl from "git-url-parse";
import {
  buildDays,
  DAY_MS,
  InconsistentCountsError,
  type Item,
  localDate,
  type Snapshot,
  startOfRange,
} from "./metrics.ts";

const ownerPattern = /^[a-z0-9-]+$/i;
const repoPattern = /^[\w.-]+$/;

export function parseRepo(input: string) {
  const value = es.trimEnd(input.trim(), "/");
  const [, url] = es.attempt(() => parseGitUrl(value));
  const invalid = new Error("Enter owner/repo or a GitHub repository URL.");
  if (!url || !["github.com", "www.github.com"].includes(url.host)) throw invalid;

  const web = (url.protocol === "https" || url.protocol === "http") && !url.user;
  const ssh = url.protocol === "ssh" && url.user === "git";
  if ((!web && !ssh) || url.password) throw invalid;

  const { owner } = url;
  const repo = url.name.replace(/(?:\.git)+$/i, "");
  if (!ownerPattern.test(owner) || !repoPattern.test(repo) || repo === "." || repo === "..")
    throw invalid;
  if (!url.pathname.startsWith(`/${owner}/`) || value.includes("/./") || value.includes("/../"))
    throw invalid;
  return `${owner}/${repo}`;
}

export interface Options {
  token?: string;
  signal?: AbortSignal;
  progress?: (coveredDays: number) => void;
  onInvalidToken?: () => void;
  request?: typeof fetch;
}

export class InvalidTokenError extends Error {}

const GitHub = Octokit.plugin(paginateRest);

function client(slug: string, { token, signal, request = fetch }: Options) {
  const github = new GitHub({ auth: token, request: { fetch: request } });
  github.hook.before("request", (req) => {
    signal?.throwIfAborted();
    // Omit the version header for anonymous browser requests to avoid CORS preflight.
    if (token || typeof window === "undefined") req.headers["x-github-api-version"] = "2022-11-28";
    if (new URL(req.url, req.baseUrl).origin !== "https://api.github.com") {
      throw new Error("Unexpected GitHub API origin.");
    }
    const timeout = AbortSignal.timeout(45_000);
    req.request = { ...req.request, signal: signal ? AbortSignal.any([signal, timeout]) : timeout };
  });
  github.hook.error("request", (error) => {
    signal?.throwIfAborted();
    if (!("status" in error) || !error.response) throw error;
    const { status, message } = error;
    if (status === 401) throw new InvalidTokenError("GitHub sign-in expired. Sign in again.");
    if (status === 404) throw new Error(`Repository ${slug} not found or inaccessible.`);
    const headers = error.response.headers;
    if (
      status === 429 ||
      (status === 403 && (headers["x-ratelimit-remaining"] === "0" || /rate limit/i.test(message)))
    ) {
      const reset = Number(headers["x-ratelimit-reset"]);
      const when = reset
        ? ` after ${new Date(reset * 1000).toLocaleTimeString("en-US")}`
        : " later";
      throw new Error(`GitHub API rate limit reached. Retry${when}.`);
    }
    throw new Error(`GitHub API ${status}: ${message}`);
  });
  return github;
}

export async function getViewer(token: string) {
  const { data } = await client("", {
    token,
    request: (url, init) => fetch(url, { ...init, cache: "no-store" }),
  }).request("GET /user");
  return { login: data.login, avatarUrl: data.avatar_url };
}

export interface RepoSuggestion {
  repo: string;
  avatarUrl?: string;
  stars: number;
}

export async function searchRepos(input: string, options: Options = {}): Promise<RepoSuggestion[]> {
  const query = input.trim();
  if (query.length < 2 || query.length > 140) return [];
  const terms = [];
  let name = query;
  const slash = query.indexOf("/");
  if (slash !== -1) {
    const owner = query.slice(0, slash);
    if (!ownerPattern.test(owner)) return [];
    terms.push(`user:${owner}`);
    name = query.slice(slash + 1);
  }
  if (name) {
    if (!name.split(/ +/).every((word) => repoPattern.test(word))) return [];
    terms.push(`${name} in:name`);
  }

  const { data } = await client(query, options).request("GET /search/repositories", {
    q: terms.join(" "),
    per_page: 5,
  });
  return data.items.map(({ full_name, owner, stargazers_count }) => ({
    repo: full_name,
    avatarUrl: owner?.avatar_url,
    stars: stargazers_count,
  }));
}

type SyncedItem = Item & { updated: number };

interface ActivityItem {
  number: number;
  createdAt: string;
  closedAt: string | null;
  mergedAt?: string | null;
}

interface ActivityPage {
  nodes: (ActivityItem & { updatedAt: string })[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

const activityQuery = `
  query Activity($owner: String!, $repo: String!, $issues: Boolean!, $prs: Boolean!,
                 $issueCursor: String, $prCursor: String) {
    repository(owner: $owner, name: $repo) {
      issues(first: 100, after: $issueCursor, orderBy: {field: UPDATED_AT, direction: DESC})
        @include(if: $issues) {
        nodes { number createdAt updatedAt closedAt }
        pageInfo { hasNextPage endCursor }
      }
      pullRequests(first: 100, after: $prCursor, orderBy: {field: UPDATED_AT, direction: DESC})
        @include(if: $prs) {
        nodes { number createdAt updatedAt closedAt mergedAt }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
`;

interface Repository {
  repo: string;
  avatarUrl?: string;
  stars?: number;
  forks?: number;
  fetchedAt: number;
  span: number;
  openIssues: number;
  openPRs: number;
  items: Item[] | Map<number, Item>;
}

export interface RepoData extends Repository {
  id: number | bigint;
  isPublic: boolean;
  start: number;
  fullSyncAt: number;
  items: Map<number, SyncedItem>;
}

export function toSnapshot(data: Repository, span = data.span): Snapshot {
  const { repo, avatarUrl, fetchedAt, openIssues, openPRs, items } = data;
  return {
    repo,
    avatarUrl,
    stars: data.stars,
    forks: data.forks,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    fetchedAt: new Date(fetchedAt).toISOString(),
    days: buildDays(startOfRange(fetchedAt, span), span, openIssues, openPRs, items.values()),
  };
}

export async function loadRepo(input: string, count: number, options: Options = {}) {
  return (await syncRepo(parseRepo(input), count, options)).snapshot;
}

export async function syncRepo(slug: string, count: number, options: Options, previous?: RepoData) {
  try {
    return await syncActivity(slug, count, options, previous);
  } catch (error) {
    if (!(error instanceof InvalidTokenError) || !options.token || options.signal?.aborted)
      throw error;
    options.onInvalidToken?.();
    return syncActivity(slug, count, { ...options, token: undefined }, previous);
  }
}

async function countOpenPRs(github: Octokit, params: { owner: string; repo: string }) {
  const { data, headers } = await github.request("GET /repos/{owner}/{repo}/pulls", {
    ...params,
    state: "open",
    // With only single PR data per page, the last page number equals to number of open PRs.
    per_page: 1,
  });
  const links = link.parseLinkHeader(headers.link);
  return Number(links?.last?.page) || data.length;
}

async function syncActivity(
  slug: string,
  count: number,
  options: Options,
  previous?: RepoData,
): Promise<{ data: RepoData; snapshot: Snapshot }> {
  const [owner, repo] = slug.split("/");
  const now = Date.now();
  const requestedStart = startOfRange(now, count);
  const controller = new AbortController();
  const signal = options.signal
    ? AbortSignal.any([options.signal, controller.signal])
    : controller.signal;
  const github = client(slug, { ...options, signal });
  const params = { owner, repo };
  const { data: meta } = await github.request("GET /repos/{owner}/{repo}", params);

  const hasPullRequests = meta.has_pull_requests !== false;
  const isPublic =
    meta.private === false && (!meta.visibility || meta.visibility === "public") && meta.id != null;
  // Perform a full sync per week for detecting deleted or transferred Issues.
  // According to current Github rules, PRs can not be deleted or transferred so don't consider them.
  const base =
    isPublic &&
    previous?.id === meta.id &&
    previous.fetchedAt <= now &&
    now - previous.fullSyncAt < 7 * DAY_MS
      ? previous
      : undefined;
  const span = Math.max(count, base?.span ?? 0);
  const start = span === count ? requestedStart : startOfRange(now, span);

  const items = new Map<number, SyncedItem>();
  function record(row: ActivityItem, updated: number, pr: boolean) {
    if ((items.get(row.number)?.updated ?? 0) > updated) return;
    if (pr && row.closedAt && row.mergedAt === undefined) {
      throw new Error("GitHub did not return PR merge information. Cannot determine merge counts.");
    }
    items.set(row.number, {
      pr,
      updated,
      created: Date.parse(row.createdAt),
      closed: row.closedAt ? Date.parse(row.closedAt) : null,
      merged: row.mergedAt ? Date.parse(row.mergedAt) : null,
    });
  }

  function progress(oldest: number) {
    if (base || !options.progress) return;
    const through = localDate(Math.min(now, oldest));
    options.progress((Date.parse(localDate(now)) - Date.parse(through)) / DAY_MS);
  }

  async function collectRest(since: number, before?: number) {
    const pages = github.paginate.iterator("GET /repos/{owner}/{repo}/issues", {
      ...params,
      state: "all",
      since: new Date(since).toISOString(),
      sort: "updated",
      direction: before === undefined ? "desc" : "asc",
      per_page: 100,
    });
    for await (const { data, headers } of pages) {
      signal.throwIfAborted();
      let updated = now;
      for (const entry of data) {
        updated = Date.parse(entry.updated_at);
        if (before !== undefined && updated >= before) return;
        record(
          {
            number: entry.number,
            createdAt: entry.created_at,
            closedAt: entry.closed_at,
            mergedAt: entry.pull_request?.merged_at,
          },
          updated,
          !!entry.pull_request,
        );
      }
      progress(headers.link?.includes('rel="next"') ? updated || now : start - 1);
    }
  }

  async function collectGraphQL() {
    type Activity = { repository: { issues?: ActivityPage; pullRequests?: ActivityPage } };
    const variables = {
      ...params,
      issues: true,
      prs: hasPullRequests,
      issueCursor: null as string | null,
      prCursor: null as string | null,
    };
    const connections = [
      { field: "issues", enabled: "issues", cursor: "issueCursor" },
      { field: "pullRequests", enabled: "prs", cursor: "prCursor" },
    ] as const;

    while (variables.issues || variables.prs) {
      const { repository } = await github.graphql<Activity>(activityQuery, variables);
      signal.throwIfAborted();
      let oldest = start - 1;
      for (const { field, enabled, cursor } of connections) {
        if (!variables[enabled]) continue;
        const page = repository[field];
        if (!page) throw new Error("GitHub returned incomplete activity data.");
        let updated = now;
        for (const row of page.nodes) {
          updated = Date.parse(row.updatedAt);
          if (updated < start) break;
          record(row, updated, field === "pullRequests");
        }
        const { hasNextPage, endCursor } = page.pageInfo;
        variables[enabled] = hasNextPage && updated >= start;
        if (!variables[enabled]) continue;
        if (!endCursor || endCursor === variables[cursor]) {
          throw new Error("GitHub did not return a new pagination cursor.");
        }
        variables[cursor] = endCursor;
        oldest = Math.max(oldest, updated);
      }
      progress(oldest);
    }
  }

  async function collectChanges() {
    if (base) {
      if (start < base.start) await collectRest(start, base.start);
      // Add an one minute time window to prevent missing updates near the boundary.
      return collectRest(Math.max(start, base.fetchedAt - 60_000));
    }

    if (options.token) {
      try {
        return await collectGraphQL();
      } catch (error) {
        if (
          items.size ||
          !(error instanceof Error) ||
          !/resource not accessible|insufficient scopes/i.test(error.message)
        )
          throw error;
      }
    }
    return collectRest(start);
  }

  const prCount = hasPullRequests && meta.open_issues_count ? countOpenPRs(github, params) : 0;
  const [openPRs] = await Promise.all([prCount, collectChanges()]).catch((error) => {
    controller.abort();
    throw error;
  });
  options.signal?.throwIfAborted();

  if (base) {
    for (const [number, item] of base.items) {
      if (item.updated >= start && !items.has(number)) items.set(number, item);
    }
  }
  const data: RepoData = {
    id: meta.id,
    start,
    stars: meta.stargazers_count,
    forks: meta.forks_count,
    repo: meta.full_name,
    avatarUrl: meta.owner?.avatar_url,
    isPublic,
    fetchedAt: now,
    fullSyncAt: base?.fullSyncAt ?? now,
    span,
    // As GitHub's open_issues_count includes pull requests.
    openIssues: meta.open_issues_count - openPRs,
    openPRs,
    items,
  };
  try {
    return { data, snapshot: toSnapshot(data) };
  } catch (error) {
    if (base && error instanceof InconsistentCountsError) return syncActivity(slug, count, options);
    throw error;
  }
}
