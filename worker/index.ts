import * as z from "zod/mini";

interface Env {
  SITE_URL: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
}

// 32 bytes encode to 43 Base64URL characters.
const oauthValue = z.base64url().check(z.length(43));
const tokenRequest = z.object({
  code: z.string().check(z.minLength(1), z.maxLength(256)),
  verifier: oauthValue,
});

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const site = new URL(env.SITE_URL);
    const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
    const client = { client_id: env.GITHUB_CLIENT_ID, redirect_uri: site.href };

    if (url.pathname === "/authorize" && request.method === "GET") {
      const state = url.searchParams.get("state");
      const challenge = url.searchParams.get("code_challenge");
      if (!z.validate(oauthValue, state) || !z.validate(oauthValue, challenge))
        return new Response("Invalid sign-in request.", { status: 400, headers });
      const params = new URLSearchParams({
        ...client,
        state,
        scope: "",
        code_challenge: challenge,
        code_challenge_method: "S256",
      });
      return new Response(null, {
        status: 302,
        headers: { ...headers, Location: `https://github.com/login/oauth/authorize?${params}` },
      });
    }

    if (url.pathname !== "/token") return new Response(null, { status: 404 });
    if (request.headers.get("Origin") !== site.origin) return new Response(null, { status: 403 });
    const cors = { ...headers, "Access-Control-Allow-Origin": site.origin };
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          "Access-Control-Allow-Methods": "POST",
          "Access-Control-Allow-Headers": "Content-Type",
        },
      });
    }
    if (request.method !== "POST") return new Response(null, { status: 405, headers: cors });
    const invalid = () => new Response(null, { status: 400, headers: cors });
    if (request.headers.get("Content-Type") !== "application/json") return invalid();
    const body = await request.json().catch(() => null);
    if (!z.validate(tokenRequest, body)) return invalid();

    try {
      const response = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        redirect: "manual",
        headers: { Accept: "application/json", "User-Agent": "gh-gauge" },
        body: new URLSearchParams({
          ...client,
          client_secret: env.GITHUB_CLIENT_SECRET,
          code: body.code,
          code_verifier: body.verifier,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) return invalid();
      const result = (await response.json()) as { access_token?: string; scope?: string };
      // For safety, don't forward GitHub errors, refresh tokens or tokens with extra privileges.
      if (!result.access_token || result.scope !== "") return invalid();
      return Response.json({ token: result.access_token }, { headers: cors });
    } catch {
      return new Response(null, { status: 502, headers: cors });
    }
  },
};
