import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { emptyRepo, requestUrl } from "./github.ts";

const token = process.env.MOCK_GH_TOKEN;
Object.assign(childProcess, { execFileSync: () => token ?? "" });
syncBuiltinESMExports();

globalThis.fetch = async (url, init) => {
  if (new Headers(init?.headers).has("authorization")) {
    return Response.json({}, { status: token === "gho_expired" ? 401 : 429 });
  }
  const { pathname } = requestUrl(url);
  if (pathname === "/repos/a/b") return Response.json(emptyRepo);
  if (pathname === "/repos/a/b/issues") return Response.json([]);
  throw new Error(`Unexpected request to ${pathname}`);
};
