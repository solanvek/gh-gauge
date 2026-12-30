#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { styleText } from "node:util";
import { Command, InvalidArgumentError, Option } from "commander";
import * as es from "es-toolkit";
import pkg from "../package.json" with { type: "json" };
import { loadRepo } from "./github.ts";
import {
  csv,
  DEFAULT_DAYS,
  duration,
  localTime,
  MAX_DAYS,
  percent,
  type Report,
  report,
} from "./metrics.ts";

const formats = ["text", "json", "csv"] as const;
const stderr = { stream: process.stderr };
const errorLabel = styleText(["bold", "red"], "error:", stderr);
const tip = styleText("cyan", "tip:", stderr);

function days(value: string) {
  const count = Number.parseInt(value, 10);
  if (!/^\d+d$/.test(value) || count < 1 || count > MAX_DAYS)
    throw new InvalidArgumentError(`\n\n  ${tip} Use 1d to ${MAX_DAYS}d, for example 7d or 30d.`);
  return count;
}

function timeZone(value: string) {
  if (!/^[+-]/.test(value)) {
    const [, zone] = es.attempt(() => new Intl.DateTimeFormat("en", { timeZone: value }));
    if (zone) return zone.resolvedOptions().timeZone;
  }
  throw new InvalidArgumentError(
    `\n\n  ${tip} Use an IANA time zone, such as Asia/Shanghai or UTC.`,
  );
}

function oauthToken() {
  const [, token] = es.attempt(() =>
    execFileSync("gh", ["auth", "token", "--hostname", "github.com"], {
      env: { ...process.env, GH_TOKEN: undefined, GITHUB_TOKEN: undefined },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3000,
    }).trim(),
  );
  return token && /^gh[ou]_/.test(token) ? token : undefined;
}

function printText(r: Report, daily: boolean) {
  const s = r.summary;
  console.log(`${r.repo}   ${r.from} – ${r.to}   as of ${localTime(r.fetchedAt)} ${r.timeZone}`);
  console.log(`Stars    ${s.stars ?? "-"}   Forks    ${s.forks ?? "-"}`);
  console.log(
    `Issues   ${s.openIssues} open   ${s.issuesOpened} opened   ${s.issuesClosed} closed`,
  );
  console.log(
    `PRs      ${s.openPRs} open   ${s.prsOpened} opened   ${s.prsMerged} merged   ${s.prsClosedUnmerged} closed unmerged   ${percent(s.prMergeRate)} merge rate\n`,
  );
  function row(name: string, ...cells: (string | number)[]) {
    console.log(name.padEnd(15) + cells.map((c) => String(c).padStart(10)).join(""));
  }
  row("Duration", "Samples", "Mean", "P50", "P90", "P95");
  for (const [label, t] of [
    ["Issue close", s.issueClose],
    ["PR merge", s.prMerge],
  ] as const) {
    row(label, t.count, ...[t.mean, t.p50, t.p90, t.p95].map(duration));
  }
  if (daily) {
    console.log();
    row("Date", "Issues", "PRs", "New issue", "Closed", "New PR", "Merged", "Unmerged");
    for (const d of r.daily)
      row(
        d.date,
        d.openIssues,
        d.openPRs,
        d.issuesOpened,
        d.issuesClosed,
        d.prsOpened,
        d.prsMerged,
        d.prsClosedUnmerged,
      );
  }
  console.log(
    styleText("yellow", "\nOpen history is estimated from the latest closure. Today is partial."),
  );
}

async function main() {
  const cli = new Command(pkg.name)
    .addHelpText("before", "GitHub repository issue and pull request analytics.\n")
    .usage("[OPTIONS] <REPOSITORY>")
    .argument("<REPOSITORY>", "Repository name (owner/repo) or GitHub URL")
    .addOption(
      new Option("--since <DAYS>", `Calendar days including today (1–${MAX_DAYS})`)
        .argParser(days)
        .default(DEFAULT_DAYS, `${DEFAULT_DAYS}d`),
    )
    .option("--timezone <TZ>", "IANA time zone (defaults to the system time zone)", timeZone)
    .addOption(new Option("--format <FORMAT>", "Output format").choices(formats).default("text"))
    .option("--daily", "Show daily counts in text mode")
    .version(`${pkg.name} ${pkg.version}`, "-V, --version", "Print version")
    .helpOption("-h, --help", "Print help")
    .addHelpText(
      "after",
      "\nUses the OAuth account from gh auth login, otherwise queries anonymously.\nOpen history is estimated from the latest closure. Reopens are not replayed.",
    )
    .configureHelp({
      argumentTerm: (arg) => `<${arg.name()}>`,
      optionTerm: (opt) => (opt.short ? opt.flags : `    ${opt.flags}`),
      optionDescription(opt) {
        const value = opt.defaultValueDescription ?? opt.defaultValue;
        const fallback = value === undefined ? "" : ` [default: ${value}]`;
        const choices = opt.argChoices ? ` [values: ${opt.argChoices.join(", ")}]` : "";
        return opt.description + fallback + choices;
      },
      styleTitle: (s) => styleText("bold", s),
      styleCommandText: (s) => styleText("bold", s),
      styleArgumentText: (s) => styleText("cyan", s),
      styleOptionText: (s) => styleText("cyan", s),
    })
    .configureOutput({
      outputError: (message, write) => write(message.replace(/^error:/, errorLabel)),
    })
    .showHelpAfterError("\nFor more information, try '--help'.")
    .parse();

  const { since, timezone, format, daily } = cli.opts<{
    since: number;
    timezone?: string;
    format: (typeof formats)[number];
    daily?: boolean;
  }>();
  if (timezone) process.env.TZ = timezone;
  const status = format === "text" && process.stderr.isTTY;
  const start = performance.now();
  if (status) console.error(styleText("cyan", "    Fetching", stderr), cli.args[0]);
  const data = report(await loadRepo(cli.args[0], since, { token: oauthToken() }));
  if (status) {
    const elapsed = ((performance.now() - start) / 1000).toFixed(2);
    console.error(styleText("green", "    Finished", stderr), `in ${elapsed}s`);
  }
  if (format === "json") console.log(JSON.stringify(data, null, 2));
  else if (format === "csv") process.stdout.write(csv(data));
  else printText(data, !!daily);
}

main().catch((error) => {
  console.error(errorLabel, error.message);
  process.exitCode = 1;
});
