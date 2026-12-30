import * as es from "es-toolkit";
import { getViewer } from "../github.ts";

function workerUrl(value = "") {
  const base = es.trimEnd(value.trim(), "/");
  if (!base || base.includes("?") || base.includes("#")) return;

  const url = URL.parse(base);
  if (!url || url.username || url.password) return;
  if (base.startsWith("https://")) return base;

  // For safety, plain HTTP is only allowed on a local development port.
  if (!base.startsWith("http://") || url.pathname !== "/") return;
  const [address] = base.slice("http://".length).split("/");
  const [host, port] = address.split(":");
  if (port && (host === "localhost" || host === "127.0.0.1")) return base;
}

const worker = workerUrl(import.meta.env.VITE_OAUTH_URL);
export const oauthEnabled = !!worker;
export const accountKey = `gh-gauge:${new URL(".", location.href).pathname}:${worker}`;
const pendingKey = `${accountKey}:pending`;

export interface Account {
  token: string;
  login: string;
  avatarUrl: string;
}

/**
 * Try to read github account information from local storage.
 *
 * @returns `null` if account does not exists or is invalid.
 */
export function readAccount(): Account | null {
  if (!oauthEnabled) return null;

  const [, account] = es.attempt<Account | null>(() =>
    JSON.parse(localStorage.getItem(accountKey) ?? "null"),
  );
  if (!account?.token || !account.login || !account.avatarUrl) return null;
  return account;
}

function base64url(bytes: Uint8Array) {
  return bytes.toBase64({ alphabet: "base64url", omitPadding: true });
}

export async function signIn() {
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const params = new URLSearchParams({ state, code_challenge: base64url(new Uint8Array(hash)) });
  sessionStorage.setItem(
    pendingKey,
    JSON.stringify({ state, verifier, search: location.search, time: Date.now() }),
  );
  location.assign(`${worker}/authorize?${params}`);
}

export async function finishSignIn(params: URLSearchParams): Promise<Account> {
  const invalid = new Error("This sign-in request is invalid or expired. Try again.");
  let pending: { state: string; verifier: string; time: number; search: string } | null;
  try {
    pending = JSON.parse(sessionStorage.getItem(pendingKey) ?? "null");
    sessionStorage.removeItem(pendingKey);
  } catch {
    throw invalid;
  } finally {
    history.replaceState(null, "", location.pathname);
  }
  if (
    !pending ||
    !pending.state ||
    pending.state !== params.get("state") ||
    !Number.isFinite(pending.time) ||
    Date.now() - pending.time > 600_000
  )
    throw invalid;
  const previous = new URLSearchParams(pending.search);
  const url = new URL(location.href);
  for (const key of ["repo", "range"]) {
    const value = previous.get(key);
    if (value) url.searchParams.set(key, value);
  }
  history.replaceState(null, "", url);
  if (params.get("error") === "access_denied") throw new Error("GitHub sign-in cancelled.");
  const code = params.get("code");
  if (!code) throw invalid;
  const response = await fetch(`${worker}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, verifier: pending.verifier }),
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error("GitHub sign-in failed. Please try again.");
  const { token } = await response.json();
  if (!token || typeof token !== "string") throw invalid;
  const account = { token, ...(await getViewer(token)) };
  es.attempt(() => localStorage.setItem(accountKey, JSON.stringify(account)));
  return account;
}
