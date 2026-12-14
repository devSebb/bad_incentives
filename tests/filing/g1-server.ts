// Test-only plumbing for the G1 filing harness: a loopback HTTP server that fronts one pair of handlers behind
// an unguessable path, the fetch wrapper every harness request goes through, and the loader for the real
// production handler. Nothing here logs a body, a header or the capability token.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import * as nodeModule from "node:module";
import { join } from "node:path";
import { Refused } from "./g1-preflight";

export const BODY_LIMIT = 16 * 1024;
const DRAIN_LIMIT = 1024 * 1024;

export type Handlers = {
  /** `POST /api/runs/v3`, the only filing path. */
  post: (request: Request) => Promise<Response>;
  /** `POST /api/runs`, the retired path. */
  legacyPost: (request: Request) => Response | Promise<Response>;
  /** `GET /api/runs`. */
  get: (request: Request) => Promise<Response>;
};

export type TestServer = {
  /** `http://127.0.0.1:<ephemeral port>` */
  origin: string;
  /** Board reads and the retired filing path. It embeds the capability, so never print it. */
  url: string;
  /** The filing path, `url` plus `/v3`. POST only. Never print it either. */
  filingUrl: string;
  /** Messages of errors thrown by a handler. Redact before printing. */
  errors: string[];
  close: () => Promise<void>;
};

const digest = (text: string) => createHash("sha256").update(text).digest();

function plain(response: ServerResponse, status: number, text: string) {
  response.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
  response.end(text);
}

/** The body as text, or null once it passes the cap. An oversized body is discarded, not kept. */
function readBody(request: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= BODY_LIMIT) chunks.push(chunk);
      else if (size > DRAIN_LIMIT) request.destroy();
    });
    request.on("end", () => resolve(size > BODY_LIMIT ? null : Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
    request.on("close", () => resolve(null));
  });
}

/**
 * Starts a server on an ephemeral loopback port. Only `POST` and `GET` on `/__g1/<token>/api/runs`, and `POST` on
 * `/__g1/<token>/api/runs/v3`, reach a handler.
 */
export async function startServer(handlers: Handlers): Promise<TestServer> {
  const token = randomBytes(32).toString("base64url");
  const expected = digest(token);
  const errors: string[] = [];
  let origin = "";

  const server = createServer((request, response) => {
    void (async () => {
      const target = request.url ?? "";
      const cut = target.indexOf("?");
      const path = cut < 0 ? target : target.slice(0, cut);
      const match = /^\/__g1\/([A-Za-z0-9_-]{1,128})\/api\/runs(\/v3)?$/.exec(path);
      if (request.socket.remoteAddress !== "127.0.0.1" || !match || !timingSafeEqual(digest(match[1]), expected)) {
        request.resume();
        return plain(response, 404, "Not found");
      }
      const filing = match[2] !== undefined;
      if (request.method !== "POST" && (filing || request.method !== "GET")) {
        request.resume();
        return plain(response, 405, "Method not allowed");
      }
      const body = await readBody(request);
      if (body === null) return plain(response, 413, "Payload too large");
      const headers = new Headers();
      for (let i = 0; i < request.rawHeaders.length; i += 2) headers.append(request.rawHeaders[i], request.rawHeaders[i + 1]);
      // The handler sees the production path. The capability prefix stays in this file.
      const url = new URL(`/api/runs${match[2] ?? ""}${cut < 0 ? "" : target.slice(cut)}`, origin);
      const answer = request.method === "POST"
        ? await (filing ? handlers.post : handlers.legacyPost)(new Request(url, { method: "POST", headers, body }))
        : await handlers.get(new Request(url, { method: "GET", headers }));
      const payload = Buffer.from(await answer.arrayBuffer());
      const out: Record<string, string> = {};
      answer.headers.forEach((value, name) => { out[name] = value; });
      response.writeHead(answer.status, out);
      response.end(payload);
    })().catch((error: unknown) => {
      errors.push(error instanceof Error ? error.message : "unknown error");
      if (response.headersSent) response.destroy();
      else plain(response, 500, "Handler error");
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string" || address.address !== "127.0.0.1") {
    server.close();
    throw new Refused("The test server is not bound to 127.0.0.1");
  }
  origin = `http://127.0.0.1:${address.port}`;
  return {
    origin, url: `${origin}/__g1/${token}/api/runs`, filingUrl: `${origin}/__g1/${token}/api/runs/v3`, errors,
    close: () => new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}

/** A fetch that reaches exactly one origin and never follows or returns a redirect. */
export function guardedFetch(allowedOrigin: string, inner: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const target = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let origin: string;
    try {
      origin = new URL(target).origin;
    } catch {
      throw new Refused("Blocked a request without an absolute URL");
    }
    if (origin !== allowedOrigin) throw new Refused("Blocked a request to an origin other than the allowed one");
    const response = await inner(input, { ...init, redirect: "manual" });
    if (response.redirected || (response.status >= 300 && response.status < 400)) {
      throw new Refused(`Blocked a redirect (HTTP ${response.status})`);
    }
    return response;
  };
}

type ResolveContext = { conditions: readonly string[] };
type ResolveHook = (
  specifier: string, context: ResolveContext, next: (specifier: string, context: ResolveContext) => unknown,
) => unknown;
let markerResolved = false;

/**
 * `lib/db.ts` imports the `server-only` marker. This repository has it only as Next's compiled copy, which
 * Next's bundler aliases; plain Node cannot find the bare name. Resolve it to that same copy and keep its own
 * rule: the empty module under the `react-server` condition, the throwing one otherwise. Nothing else is remapped.
 */
function resolveServerOnlyMarker(repo: string) {
  if (markerResolved) return;
  const marker = join(repo, "node_modules", "next", "dist", "compiled", "server-only");
  const { registerHooks } = nodeModule as unknown as { registerHooks?: (hooks: { resolve: ResolveHook }) => unknown };
  if (!registerHooks || !existsSync(join(marker, "empty.js")) || !existsSync(join(marker, "index.js"))) {
    throw new Refused("Cannot resolve the server-only marker: needs Node 22.15 or later and the installed next package");
  }
  registerHooks({
    resolve: (specifier, context, next) => specifier === "server-only"
      ? next(join(marker, context.conditions.includes("react-server") ? "empty.js" : "index.js"), context)
      : next(specifier, context),
  });
  markerResolved = true;
}

/** The real route exports, with their registry and whatever environment this process really has. */
export async function loadProductionHandlers(repo: string): Promise<Handlers> {
  resolveServerOnlyMarker(repo);
  const [board, filing] = await Promise.all([import("../../app/api/runs/route"), import("../../app/api/runs/v3/route")]);
  return {
    post: async request => filing.POST(request),
    legacyPost: board.POST,
    get: async request => board.GET(request),
  };
}
