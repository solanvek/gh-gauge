import * as es from "es-toolkit";
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  CircleCheck,
  CircleDot,
  GitMerge,
  GitPullRequest,
} from "lucide-react";
import { memo, useEffect, useState, type ComponentProps } from "react";
import { duration, percent, type Report, type ResolutionBin } from "../metrics.ts";
import type ChartView from "./Chart.tsx";
import { num } from "./common.ts";

const openIssues = {
  key: "openIssues",
  label: "Open issues",
  icon: CircleDot,
  color: "var(--color-success)",
} as const;
const openPRs = {
  key: "openPRs",
  label: "Open PRs",
  icon: GitPullRequest,
  color: "var(--color-accent)",
} as const;
const issuesClosed = {
  key: "issuesClosed",
  label: "Issues closed",
  icon: CircleCheck,
  color: "var(--color-severe)",
} as const;
const prsMerged = {
  key: "prsMerged",
  label: "PRs merged",
  icon: GitMerge,
  color: "var(--color-done)",
} as const;

function placeholder(message: string) {
  return function Placeholder(props: ComponentProps<typeof ChartView>) {
    return "spark" in props ? null : (
      <div className={props.bars ? "chart chart-empty" : "chart chart-backlog chart-empty"}>
        {message}
      </div>
    );
  };
}

const LoadingChart = placeholder("Loading chart…");
const charts = import("./Chart.tsx").then(
  (module) => module.default,
  () => placeholder("Chart unavailable. Reload to retry."),
);

export function Segments({
  items,
  active,
  onChange,
  label,
  variant,
}: {
  variant: "range" | "compact";
  items: string[];
  active: number;
  onChange: (index: number) => void;
  label: string;
}) {
  const range = variant === "range";
  const button = range
    ? "flex-1 aria-pressed:bg-soft aria-pressed:font-semibold aria-pressed:text-accent"
    : "px-1.5 text-xs text-muted hover:text-ink aria-pressed:bg-panel aria-pressed:text-ink aria-pressed:shadow-panel sm:px-2";
  return (
    <div
      className={`inline-flex h-8 gap-0.5 rounded-lg border p-0.5 ${range ? "w-36 border-line bg-panel shadow-panel sm:w-40 md:w-48 max-sm:mr-auto" : "border-transparent bg-hover"}`}
      role="group"
      aria-label={label}
    >
      {items.map((text, i) => (
        <button
          className={`rounded-md ${button}`}
          key={text}
          aria-pressed={i === active}
          onClick={() => onChange(i)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function Legend({
  lines,
  className,
}: {
  className: string;
  lines: { label: string; color: string }[];
}) {
  return (
    <div className={`flex items-center text-xs sm:text-sm ${className}`}>
      {lines.map(({ label, color }) => (
        <span key={label} className="flex items-center gap-2">
          <i className="size-2 rounded-full" style={{ background: color }} />
          {label}
        </span>
      ))}
    </div>
  );
}

function overviewTrend(values: number[]) {
  if (values.length <= 30) return values;
  const size = Math.ceil(values.length / 30);
  return es.chunk(values, size).map(es.mean);
}

function NetChange({ value }: { value: number }) {
  const Arrow = value < 0 ? ArrowDownRight : ArrowUpRight;
  return (
    <>
      <span
        className={`flex items-center gap-px font-semibold ${value < 0 ? "text-severe" : "text-success"}`}
      >
        {value !== 0 && <Arrow size={14} />}
        {value > 0 && "+"}
        {num(value)}
      </span>
      net change
    </>
  );
}

function ShareBar({
  count,
  total,
  issue = false,
}: {
  count: number;
  total: number;
  issue?: boolean;
}) {
  const share = total ? count / total : null;
  return (
    <div
      className={`flex items-center gap-1 sm:gap-2 ${issue ? "" : "flex-row-reverse text-right"}`}
    >
      <span className="w-9 sm:w-10">
        <span className="sr-only">{issue ? "Issue close" : "PR merge"} </span>
        {percent(share)}
      </span>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-hover">
        <div
          className={`h-full rounded-full ${issue ? "ml-auto bg-severe" : "bg-done"}`}
          style={{ width: `${(share ?? 0) * 100}%` }}
        />
      </div>
    </div>
  );
}

export const Dashboard = memo(function Dashboard({
  data,
  distribution,
}: {
  data: Report;
  distribution: ResolutionBin[];
}) {
  const [Chart, setChart] = useState(() => LoadingChart);
  useEffect(() => {
    void charts.then((view) => setChart(() => view));
  }, []);
  const { summary: s, daily } = data;
  const cards = [
    { ...openIssues, detail: <NetChange value={s.issuesOpened - s.issuesClosed} /> },
    { ...openPRs, detail: <NetChange value={s.prsOpened - s.prsMerged - s.prsClosedUnmerged} /> },
    { ...issuesClosed, detail: `Last ${daily.length} days` },
    {
      ...prsMerged,
      detail: (
        <span
          title={`${num(s.prsMerged)} merged out of ${num(s.prsMerged + s.prsClosedUnmerged)} closed PRs`}
        >
          <b className="font-semibold text-done">{percent(s.prMergeRate)}</b> merge rate
        </span>
      ),
    },
  ];
  const medians = [
    { label: "Issue close", color: "bg-severe", value: s.issueClose.p50 },
    { label: "PR merge", color: "bg-done", value: s.prMerge.p50 },
  ];
  const backlog = [
    { label: "Issues", color: openIssues.color, values: daily.map((d) => d.openIssues) },
    { label: "Pull requests", color: openPRs.color, values: daily.map((d) => d.openPRs) },
  ];
  return (
    <>
      <div className="panel-grid grid-cols-2 md:mt-6 md:grid-cols-4">
        {cards.map(({ key, icon: Icon, label, color, detail }) => (
          <article key={key} className="panel p-3 sm:p-4 lg:p-5">
            <div className="flex items-center gap-1.5 text-xs font-semibold sm:gap-2 sm:text-sm">
              <span
                className="grid size-6 place-items-center rounded-lg bg-current/11 sm:size-7"
                style={{ color }}
              >
                <Icon size={16} />
              </span>
              {label}
            </div>
            <div className="mt-3 mb-1 flex items-center justify-between gap-2">
              <strong className="text-2xl leading-tight font-bold tracking-tighter sm:text-3xl">
                {num(s[key])}
              </strong>
              <Chart spark={overviewTrend(daily.map((d) => d[key]))} color={color} />
            </div>
            <div className="flex items-center gap-1 text-xs text-muted">{detail}</div>
          </article>
        ))}
      </div>
      <section className="panel">
        <div className="panel-head max-sm:flex-wrap">
          <h2>Open backlog</h2>
          <Legend lines={backlog} className="gap-4 max-sm:mt-2 max-sm:basis-full md:gap-5" />
        </div>
        <Chart dates={daily.map((d) => d.date)} series={backlog} />
      </section>
      <div className="panel-grid grid-cols-1 md:grid-cols-2">
        <DailyActivity key={data.repo} daily={daily} Chart={Chart} />
        <section className="panel @container tabular-nums">
          <h2 className="flex items-center md:min-h-8">Resolution time</h2>
          <div className="my-4 grid grid-cols-2 gap-x-4 @sm:my-5 @sm:gap-x-8">
            {medians.map(({ label, color, value }) => (
              <div key={label}>
                <div className="flex items-center gap-1.5 text-xs font-semibold @sm:text-sm">
                  <i className={`size-2 rounded-full ${color}`} />
                  {label}
                </div>
                <div className="mt-1 flex items-baseline gap-1.5 text-xs text-muted">
                  <strong className="text-xl leading-tight font-bold tracking-tighter text-ink @sm:text-3xl">
                    {duration(value)}
                  </strong>
                  median
                </div>
              </div>
            ))}
          </div>
          <ul className="grid gap-2.5 border-t border-line pt-4 text-xs">
            {distribution.map(({ label, issues, prs }) => (
              <li
                key={label}
                className="grid grid-cols-[1fr_68px_1fr] @sm:grid-cols-[1fr_84px_1fr] items-center"
              >
                <span className="col-start-2 row-start-1 text-center text-muted">{label}</span>
                <ShareBar count={issues} total={s.issueClose.count} issue />
                <ShareBar count={prs} total={s.prMerge.count} />
              </li>
            ))}
          </ul>
        </section>
      </div>
      <DailyBreakdown key={data.repo} daily={daily} />
    </>
  );
});

const activityModes = [
  { label: "Closed & merged", series: [issuesClosed, prsMerged] },
  {
    label: "Opened",
    series: [
      { key: "issuesOpened", label: "Issues opened", color: openIssues.color },
      { key: "prsOpened", label: "PRs opened", color: openPRs.color },
    ],
  },
] as const;

function DailyActivity({ daily, Chart }: { daily: Report["daily"]; Chart: typeof LoadingChart }) {
  const [mode, setMode] = useState(0);
  const flow = activityModes[mode].series.map(({ key, label, color }) => ({
    label,
    color,
    values: daily.map((day) => day[key]),
  }));
  return (
    <section className="panel flex flex-col">
      <div className="panel-head max-sm:flex-wrap">
        <h2>Daily activity</h2>
        <Segments
          variant="compact"
          label="Activity"
          items={activityModes.map(({ label }) => label)}
          active={mode}
          onChange={setMode}
        />
      </div>
      <Legend lines={flow} className="my-4 flex-1 gap-5 sm:my-5" />
      <Chart dates={daily.map((d) => d.date)} series={flow} bars />
    </section>
  );
}

function DailyBreakdown({ daily }: { daily: Report["daily"] }) {
  const [visible, setVisible] = useState(10);
  return (
    <section className="panel">
      <h2>Daily breakdown</h2>
      <div className="overflow-auto">
        <table className="mt-3 w-full text-right whitespace-nowrap tabular-nums">
          <thead>
            <tr>
              {[
                "Date",
                openIssues.label,
                openPRs.label,
                "New issues",
                issuesClosed.label,
                "New PRs",
                prsMerged.label,
                "Closed unmerged",
                "Close P50",
                "Merge P50",
              ].map((label) => (
                <th key={label} className="text-xs font-semibold text-muted">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {daily
              .slice(-visible)
              .reverse()
              .map((d) => (
                <tr key={d.date} className="hover:bg-page">
                  <td>{d.date}</td>
                  {[
                    d.openIssues,
                    d.openPRs,
                    d.issuesOpened,
                    d.issuesClosed,
                    d.prsOpened,
                    d.prsMerged,
                    d.prsClosedUnmerged,
                  ].map((n, i) => (
                    <td key={i}>{num(n)}</td>
                  ))}
                  <td>{duration(d.issueClose.p50)}</td>
                  <td>{duration(d.prMerge.p50)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {visible < daily.length && (
        <button className="mx-auto mt-4 flex h-8 px-4" onClick={() => setVisible(visible + 30)}>
          <span className="-translate-y-px">Show more</span>
          <ChevronDown size={16} />
        </button>
      )}
    </section>
  );
}
