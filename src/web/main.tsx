import {
  AlertCircle,
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  CodeXml,
  Download,
  FileSpreadsheet,
  GitFork,
  LoaderCircle,
  RefreshCw,
  Star,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import sample from "../example.json" with { type: "json" };
import { getViewer, InvalidTokenError, parseRepo, toSnapshot } from "../github.ts";
import { type Account, accountKey, finishSignIn, oauthEnabled, readAccount } from "./auth.ts";
import { csv, DEFAULT_DAYS, report, resolutionDistribution, type Snapshot } from "../metrics.ts";
import { isFresh, loadCachedRepo } from "./cache.ts";
import { formatDate, num } from "./common.ts";
import { Dashboard, Segments } from "./Dashboard.tsx";
import { Header } from "./Header.tsx";
import { Avatar } from "./RepoSearch.tsx";
import "./style.css";

const example = toSnapshot(sample);
const ranges = [7, 30, 90, 365];
const rangeLabels = ranges.map((days) => (days === 365 ? "1Y" : `${days}D`));
const root = createRoot(document.getElementById("root")!);

async function initializeSession() {
  const callback = new URLSearchParams(location.search);
  if (!oauthEnabled || (!callback.has("code") && !callback.has("error"))) {
    return { account: readAccount(), verified: false, error: "" };
  }

  root.render(
    <main role="status" className="grid min-h-dvh place-items-center">
      Signing in with GitHub…
    </main>,
  );
  try {
    return { account: await finishSignIn(callback), verified: true, error: "" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "GitHub sign-in failed.";
    return { account: readAccount(), verified: false, error: message };
  }
}

function readQuery() {
  const params = new URLSearchParams(location.search);
  const range = params.get("range")?.toLowerCase();
  const days = ranges.find((n) => range === `${n}d` || range === String(n)) ?? DEFAULT_DAYS;
  const repo = params.get("repo") || (days > example.days.length ? example.repo : null);
  return { repo, days };
}

const signOutChannel =
  oauthEnabled && typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(accountKey) : null;

interface Session {
  account: Account | null;
  verified: boolean;
  error: string;
}

function App({ session }: { session: Session }) {
  const [initial] = useState(readQuery);
  const [snapshot, setSnapshot] = useState<Snapshot>(example);
  const [range, setRange] = useState(Math.min(initial.days, example.days.length));
  const [account, setAccount] = useState(session.account);
  const [error, setError] = useState(session.error);
  const [busy, setBusy] = useState(initial.repo);
  const controller = useRef<AbortController | null>(null);
  const data = useMemo(() => report(snapshot, range), [snapshot, range]);
  const distribution = useMemo(
    () => resolutionDistribution(snapshot.days.slice(-range)),
    [snapshot, range],
  );
  const [owner, name] = snapshot.repo.split("/");

  function cancelLoad() {
    controller.current?.abort();
    setBusy(null);
  }

  function clearAccount() {
    const saved = readAccount();
    if (saved && saved.token !== account?.token) return false;
    setAccount(null);
    try {
      localStorage.removeItem(accountKey);
    } catch {
      setError("Could not clear saved sign-in. Clear site data before leaving this device.");
    }
    return true;
  }

  function signOut() {
    cancelLoad();
    if (clearAccount()) signOutChannel?.postMessage("sign-out");
  }

  useLayoutEffect(() => {
    if (busy || (!location.search && snapshot === example && range === DEFAULT_DAYS)) return;
    const url = new URL(location.href);
    url.search = "";
    if (snapshot !== example) url.searchParams.set("repo", snapshot.repo);
    url.searchParams.set("range", `${range}d`);
    if (url.href !== location.href) history.replaceState(null, "", url);
  }, [snapshot, range, busy]);

  async function load(value: string, days: number, refresh = false) {
    controller.current?.abort();
    const task = new AbortController();
    controller.current = task;
    try {
      const repo = parseRepo(value);
      setBusy(repo);
      await loadCachedRepo(repo, days, {
        token: account?.token,
        onInvalidToken: clearAccount,
        refresh,
        onSnapshot: (next) => {
          setSnapshot(next);
          setRange(days);
        },
        signal: task.signal,
        progress: (coveredDays) => setBusy(`${repo} ${coveredDays}/${days} days`),
      });
    } catch (e) {
      if (!task.signal.aborted)
        setError(`${value} - ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (!task.signal.aborted) setBusy(null);
    }
  }

  useEffect(() => {
    if (account && !session.verified) {
      void getViewer(account.token).catch((error) => {
        if (error instanceof InvalidTokenError) clearAccount();
      });
    }
    if (initial.repo) void load(initial.repo, initial.days);
    return () => controller.current?.abort();
  }, []);
  useEffect(() => {
    if (!oauthEnabled) return;
    function syncAccount(event: StorageEvent) {
      if (event.key !== accountKey && event.key !== null) return;
      if (event.key === null || event.newValue !== null) cancelLoad();
      setAccount(readAccount());
    }
    function onSignOut(event: MessageEvent) {
      if (event.data === "sign-out" && !readAccount()) cancelLoad();
    }
    window.addEventListener("storage", syncAccount);
    signOutChannel?.addEventListener("message", onSignOut);
    return () => {
      window.removeEventListener("storage", syncAccount);
      signOutChannel?.removeEventListener("message", onSignOut);
    };
  }, []);

  function download(format: "json" | "csv") {
    const file = new Blob([format === "csv" ? csv(data) : JSON.stringify(data, null, 2)], {
      type: format === "csv" ? "text/csv" : "application/json",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file);
    a.download = `${owner}-${name}-${data.from}-${data.to}.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const refreshLabel = "Refresh data";
  const yearChanged = data.from.slice(0, 4) !== data.to.slice(0, 4);

  return (
    <>
      <Header
        account={account}
        onInvalidToken={clearAccount}
        onSignOut={signOut}
        onError={setError}
        onSelect={(repo) => {
          setError("");
          void load(repo, DEFAULT_DAYS);
        }}
      />
      <main className="page-width pt-6 pb-5 sm:pt-8">
        {(error || busy) && (
          <div
            className={`mb-4 flex items-center gap-2 rounded-lg px-4 py-3 wrap-anywhere [&_button]:ml-auto [&_button]:text-inherit ${busy ? "bg-soft text-accent" : "bg-danger-soft text-danger"}`}
            role={busy ? "status" : "alert"}
          >
            {busy ? (
              <>
                <LoaderCircle className="animate-spin" size={16} />
                <span>Loading {busy}</span>
                <button onClick={cancelLoad}>Cancel</button>
              </>
            ) : (
              <>
                <AlertCircle size={16} />
                {error}
                <button title="Close" onClick={() => setError("")}>
                  <X size={16} />
                </button>
              </>
            )}
          </div>
        )}
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center sm:gap-3">
          <div className="flex min-w-0 items-start gap-3 md:items-center md:gap-4">
            <Avatar
              owner={owner}
              avatarUrl={snapshot.avatarUrl}
              className="size-10 rounded-xl text-2xl sm:size-12"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h1 className="min-w-0 text-xl leading-tight font-bold tracking-tighter wrap-anywhere sm:text-2xl">
                  <a
                    className="group flex items-center text-accent"
                    href={`https://github.com/${snapshot.repo}`}
                    target="_blank"
                  >
                    <span className="font-medium">{owner}</span>
                    <span className="mx-1.5 font-normal text-muted">/</span>
                    {name}
                    <ArrowUpRight size={16} className="ml-2 text-muted group-hover:text-accent" />
                  </a>
                </h1>
                {data.summary.stars !== null && (
                  <div className="flex items-center gap-3 text-xs font-medium text-muted tabular-nums sm:text-sm">
                    <span className="inline-flex items-center gap-1" title="Stars">
                      <Star size={16} />
                      <span className="sr-only">Stars</span>
                      {num(data.summary.stars)}
                    </span>
                    {data.summary.forks !== null && (
                      <span className="inline-flex items-center gap-1" title="Forks">
                        <GitFork size={16} />
                        <span className="sr-only">Forks</span>
                        {num(data.summary.forks)}
                      </span>
                    )}
                  </div>
                )}
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                <CalendarDays size={14} />
                {formatDate(data.from, yearChanged)} – {formatDate(data.to, true)}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Segments
              items={rangeLabels}
              label="Date range"
              variant="range"
              active={ranges.indexOf(range)}
              onChange={(i) => {
                if (busy) return;
                setError("");
                const n = ranges[i];
                if (n <= snapshot.days.length && (snapshot === example || isFresh(snapshot)))
                  setRange(n);
                else void load(snapshot.repo, n);
              }}
            />
            <button
              className="size-8 border border-line bg-control shadow-panel hover:bg-hover"
              disabled={!!busy}
              onClick={() => {
                setError("");
                void load(snapshot.repo, range, true);
              }}
              title={refreshLabel}
              aria-label={refreshLabel}
            >
              <RefreshCw size={16} className={busy ? "animate-spin" : ""} />
            </button>
            <button
              className="h-8 border border-primary-border bg-primary px-2 text-white shadow-panel [anchor-name:--export] hover:bg-primary-hover sm:px-3"
              popoverTarget="export-menu"
            >
              <Download size={16} />
              Export
              <ChevronDown size={14} />
            </button>
            <div id="export-menu" className="action-menu [position-anchor:--export]" popover="auto">
              <button
                popoverTarget="export-menu"
                popoverTargetAction="hide"
                onClick={() => download("csv")}
              >
                <FileSpreadsheet size={16} />
                CSV
              </button>
              <button
                popoverTarget="export-menu"
                popoverTargetAction="hide"
                onClick={() => download("json")}
              >
                <CodeXml size={16} />
                JSON
              </button>
            </div>
          </div>
        </div>
        <Dashboard data={data} distribution={distribution} />
      </main>
    </>
  );
}

root.render(<App session={await initializeSession()} />);
