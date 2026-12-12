// Serves the browser fixture `tests/world-switch.browser.tsx` on http://127.0.0.1:3207/.
// Bundles in memory with the esbuild that ships with tsx (no new dependency). Serves two
// fixed routes from memory; no file is read per request and nothing is written.
//
//   node tests/world-switch.mjs [--build-only]
//
// Open the page: the tab title becomes PASS or FAIL and `#result` holds the detail.
// Stop with Ctrl-C.
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("tsx"))("esbuild");

const stubs = {
  // Only reached if the world root fails to follow the agreed props.
  "next/navigation": "export function notFound() { throw new Error('notFound() called'); }",
  "next/dynamic": "export default function dynamic() { return () => null; }",
};

const fixturePlugin = {
  name: "fixture-stubs",
  setup(b) {
    b.onResolve({ filter: /^next\/(navigation|dynamic)$/ }, args => ({ path: args.path, namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, args => ({ contents: stubs[args.path], loader: "js" }));
    b.onLoad({ filter: /\.css$/ }, () => ({ contents: "export default new Proxy({}, { get: () => '' });", loader: "js" }));
  },
};

const result = await build({
  entryPoints: [`${root}tests/world-switch.browser.tsx`],
  absWorkingDir: root,
  bundle: true,
  write: false,
  format: "iife",
  platform: "browser",
  jsx: "automatic",
  minify: false,
  define: { "process.env.NODE_ENV": '"development"' },
  plugins: [fixturePlugin],
  logLevel: "warning",
});
const script = result.outputFiles[0].text;

if (process.argv.includes("--build-only")) {
  console.log(`Bundled fixture: ${script.length} bytes`);
} else {
  const page = '<!doctype html><meta charset="utf-8"><title>RUNNING</title><script defer src="/bundle.js"></script><body></body>';
  createServer((request, response) => {
    const routes = {
      "/": ["text/html; charset=utf-8", page],
      "/bundle.js": ["text/javascript; charset=utf-8", script],
    };
    const route = request.method === "GET" ? routes[request.url] : undefined;
    response.writeHead(route ? 200 : 404, { "content-type": route?.[0] ?? "text/plain", "cache-control": "no-store" });
    response.end(route?.[1] ?? "Not found");
  }).listen(3207, "127.0.0.1", () => console.log("World switch fixture: http://127.0.0.1:3207/"));
}
