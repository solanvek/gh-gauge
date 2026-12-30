import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "vite-plus/test";
import pkg from "../package.json" with { type: "json" };

function run(args: string[], { token, status = 0 }: { token?: string; status?: number } = {}) {
  const argv = ["--import", "./tests/fixtures/cli.ts", "src/cli.ts", ...args];
  const result = spawnSync(process.execPath, argv, {
    encoding: "utf8",
    env: { PATH: "", MOCK_GH_TOKEN: token },
    timeout: 5000,
  });
  assert.equal(result.status, status, result.stderr);
  if (status === 0) assert.equal(result.stderr, "");
  else assert.equal(result.stdout, "");
  return result;
}

test("CLI retries expired credentials but not rate limits", () => {
  const args = ["a/b", "--since=7d", "--format=json"];
  const expired = run(args, { token: "gho_expired" });
  assert.equal(JSON.parse(expired.stdout).daily.length, 7);
  const limited = run(args, { token: "gho_limited", status: 1 });
  assert.match(limited.stderr, /rate limit/);
});

test("CLI ignores personal access tokens saved by gh", () => {
  const result = run(["a/b", "--format=json"], { token: "ghp_personal" });
  assert.equal(JSON.parse(result.stdout).repo, "a/b");
});

test("CLI help and version work without a repository", () => {
  assert.ok(run(["--help"]).stdout.includes("Usage: gh-gauge"));
  assert.equal(run(["-V"]).stdout.trim(), `gh-gauge ${pkg.version}`);
});

test("CLI suggests corrections on stderr", () => {
  for (const [option, value, hint] of [
    ["--since", "30", "7d"],
    ["--timezone", "Invalid/Zone", "IANA"],
    ["--format", "xml", "json"],
  ]) {
    const { stderr } = run(["a/b", option, value], { status: 1 });
    assert.ok(stderr.startsWith("error:"));
    assert.ok(stderr.includes(hint));
  }
});

test("CLI writes clean JSON and CSV to stdout", () => {
  const json = run(["--timezone", "Asia/Shanghai", "https://github.com/a/b", "--format=json"]);
  const data = JSON.parse(json.stdout);
  assert.equal(data.repo, "a/b");
  assert.equal(data.timeZone, "Asia/Shanghai");
  assert.equal(data.daily.length, 30);
  const csv = run(["a/b", "--since", "7d", "--format", "csv"]);
  assert.match(csv.stdout, /^date,/);
  assert.equal(csv.stdout.trim().split("\n").length, 8);
});

test("CLI prints daily rows only when requested", () => {
  const args = ["a/b", "--since", "1d"];
  const row = /^\d{4}-\d{2}-\d{2}\s+0\s+0/m;
  assert.doesNotMatch(run(args).stdout, row);
  const daily = run([...args, "--daily"]);
  assert.ok(!daily.stdout.includes("\x1b"));
  assert.match(daily.stdout, row);
});
