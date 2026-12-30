import assert from "node:assert/strict";
import { test, vi } from "vite-plus/test";
import worker from "../worker/index.ts";

const env = {
  SITE_URL: "https://example.org/gh-gauge/",
  GITHUB_CLIENT_ID: "test-client",
  GITHUB_CLIENT_SECRET: "test-secret",
};
const origin = new URL(env.SITE_URL).origin;
const verifier = "v".repeat(43);
const state = "s".repeat(43);
const challenge = "c".repeat(43);

const tokenUrl = "https://worker.example/token";
const credentials = { code: "test", verifier };
const other = "https://other.example";

function authorize(params: Record<string, string>) {
  const url = new URL("https://worker.example/authorize");
  url.search = new URLSearchParams(params).toString();
  return worker.fetch(new Request(url), env);
}

function exchange(body: object, from = origin) {
  const request = new Request(tokenUrl, {
    method: "POST",
    headers: { Origin: from, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return worker.fetch(request, env);
}

test("authorization requires PKCE and fixes the callback and scope", async () => {
  assert.equal((await authorize({ state })).status, 400);
  const params = { state, code_challenge: challenge, redirect_uri: other, scope: "repo" };
  const response = await authorize(params);
  assert.equal(response.status, 302);
  const redirect = new URL(response.headers.get("location")!);
  assert.equal(redirect.origin + redirect.pathname, "https://github.com/login/oauth/authorize");
  assert.deepEqual(Object.fromEntries(redirect.searchParams), {
    client_id: env.GITHUB_CLIENT_ID,
    redirect_uri: env.SITE_URL,
    scope: "",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
});

test("invalid OAuth parameters never reach GitHub", async () => {
  const outbound = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
  const response = await authorize({ state: "invalid", code_challenge: challenge });
  assert.equal(response.status, 400);
  assert.equal((await exchange({ code: "test", verifier: "invalid" })).status, 400);
  assert.equal((await exchange({ code: "", verifier })).status, 400);
  assert.equal(outbound.mock.calls.length, 0);
});

test("only the configured origin may exchange codes", async () => {
  const request = new Request(tokenUrl, { method: "OPTIONS", headers: { Origin: origin } });
  const { status, headers } = await worker.fetch(request, env);
  assert.equal(status, 204);
  assert.equal(headers.get("access-control-allow-origin"), origin);
  assert.equal(headers.get("access-control-allow-methods"), "POST");
  assert.equal(headers.get("access-control-allow-headers")?.toLowerCase(), "content-type");

  const outbound = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
  assert.equal((await exchange(credentials, other)).status, 403);
  assert.equal(outbound.mock.calls.length, 0);
});

test("the exchange returns only the access token and forbids caching", async () => {
  const result = { access_token: "example", scope: "", refresh_token: "unused" };
  const outbound = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(result));
  const response = await exchange({ ...credentials, redirect_uri: other });

  const [url, init] = outbound.mock.calls[0];
  assert.equal(url, "https://github.com/login/oauth/access_token");
  assert.equal(init?.redirect, "manual");
  assert.deepEqual(Object.fromEntries(init?.body as URLSearchParams), {
    client_id: env.GITHUB_CLIENT_ID,
    client_secret: env.GITHUB_CLIENT_SECRET,
    redirect_uri: env.SITE_URL,
    code: "test",
    code_verifier: verifier,
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("access-control-allow-origin"), origin);
  assert.deepEqual(await response.json(), { token: "example" });
});

test("the exchange rejects missing tokens, extra scopes and GitHub errors", async () => {
  const outbound = vi.spyOn(globalThis, "fetch");
  for (const result of [
    { scope: "" },
    { access_token: "private", scope: "repo" },
    { error: "bad_verification_code" },
  ]) {
    outbound.mockResolvedValueOnce(Response.json(result));
    const response = await exchange(credentials);
    assert.equal(response.status, 400);
    assert.equal(await response.text(), "");
  }
});
