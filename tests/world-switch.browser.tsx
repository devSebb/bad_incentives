/**
 * Browser-only fixture for the M3 "selected world only" and "stale board" gates.
 * Not a vitest file (no `.test.`). Bundled and served by `tests/world-switch.mjs`.
 *
 * One mounted React root renders the production `WorldRoot` and `useWorldBoard` with two
 * fixture worlds. Experience loaders (`React.lazy`) and board requests are deferred and
 * resolved by hand, out of order. `window.fetch` is replaced by an in-page mock that
 * ignores aborts, so only the production loader's own staleness guard can hide old data.
 * No network request leaves the page. Result: `document.title`, `#result`, `window.__WORLD_SWITCH__`.
 */
import { lazy, useEffect, useState, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { useWorldBoard } from "../components/worlds-board/useWorldBoard";
import WorldRoot from "../components/worlds/WorldRoot";
import type { WorldExperienceProps } from "../components/worlds/registry";
import type { WorldDefinition } from "../lib/worlds/catalog";

const DATE = "2026-12-11";
const ALPHA: WorldDefinition = { id: "alpha", slug: "alpha", name: "Alpha", scenario: "rules-alpha", simVersion: 1, scoreLabel: "Alpha points", robotMetricLabel: "Alpha metric" };
const BRAVO: WorldDefinition = { id: "bravo", slug: "bravo", name: "Bravo", scenario: "rules-bravo", simVersion: 2, scoreLabel: "Bravo points", robotMetricLabel: "Bravo metric" };
const WORLDS = [ALPHA, BRAVO] as const;

type Row = { name: string; score: number };
type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };
type Request = { world: string; signal: AbortSignal; respond: (name: string, score: number) => void };

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  return { promise: new Promise<T>(r => { resolve = r; }), resolve };
}

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const parseRow = (value: unknown): Row | undefined => {
  const row = value as Partial<Row> | null;
  return row && typeof row.name === "string" && typeof row.score === "number" ? { name: row.name, score: row.score } : undefined;
};

// --- Recorded state -------------------------------------------------------------------
const requests: Request[] = [];
const live = new Set<number>(); // mounted experience instances
const events: string[] = [];
let instances = 0;

// Abort-ignoring mock: the promise settles only when the test says so, never on abort.
window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), window.location.href);
  const params = url.searchParams;
  const signal = init?.signal;
  if (url.pathname !== "/api/runs" || !signal) throw new Error(`Unexpected fetch ${String(input)}`);
  const pending = deferred<Response>();
  requests.push({
    world: params.get("world") ?? "",
    signal,
    respond: (name, score) => pending.resolve(new Response(JSON.stringify({
      world: params.get("world"), date: params.get("date"), scenario: params.get("scenario"), simVersion: Number(params.get("simVersion")),
      totalRuns: 1, top: [{ name, score }], shame: [], loopholes: [],
    }))),
  });
  return pending.promise;
}) as typeof fetch;

// --- Fixture experience: production hook, rules from the world, scores from the board --
function Experience({ world, worldSelector }: WorldExperienceProps) {
  const [id] = useState(() => ++instances);
  const { state } = useWorldBoard(world, { date: DATE, parseRow });
  useEffect(() => {
    live.add(id);
    events.push(`mount ${world.id}#${id}`);
    return () => { live.delete(id); events.push(`unmount ${world.id}#${id}`); };
  }, [id, world.id]);
  return (
    <main data-world={world.id}>
      <header>{worldSelector}</header>
      <p>Rules: {world.scenario}</p>
      {state.status === "loading" && <p>Board loading</p>}
      {state.status === "error" && <p>Board error</p>}
      {state.status === "ready" && <ul>{state.board.top.map(row => <li key={row.name}>{world.scoreLabel} {row.name} = {row.score}</li>)}</ul>}
    </main>
  );
}

const loaders = { alpha: deferred<{ default: ComponentType<WorldExperienceProps> }>(), bravo: deferred<{ default: ComponentType<WorldExperienceProps> }>() };
const experiences = {
  alpha: lazy(() => loaders.alpha.promise),
  bravo: lazy(() => loaders.bravo.promise),
};
const loaded = { default: Experience };

// --- Harness ---------------------------------------------------------------------------
const container = document.createElement("div");
document.body.append(container);
const root = createRoot(container);
const ui = () => container.textContent ?? "";
const show = (id: string) => root.render(<WorldRoot worldId={id} worlds={WORLDS} experiences={experiences} />);

function check(condition: boolean, message: string) {
  if (!condition) throw new Error(`${message}\n  ui: ${JSON.stringify(ui())}\n  events: ${events.join(", ")}`);
}

async function until(condition: () => boolean, message: string) {
  for (let i = 0; i < 200 && !condition(); i++) await sleep(5);
  check(condition(), `Timed out: ${message}`);
}

/** Lets React and pending promise callbacks run before an absence is asserted. */
const settle = () => sleep(50);
const loading = () => container.querySelector('[aria-busy="true"]') !== null && /Loading/.test(ui());
const selectorShown = () => container.querySelector('nav[aria-label="Worlds"]') !== null;
const lacks = (...texts: string[]) => texts.every(text => !ui().includes(text));

async function run() {
  // 1. A loader pending: fallback only, selector present, no world UI.
  show("alpha");
  await until(loading, "A fallback");
  check(selectorShown() && lacks("Rules:", "Alpha points", "Bravo points"), "A loading shows only fallback and selector");

  // 2. Switch to B with B's loader pending: still fallback, nothing from A.
  show("bravo");
  await settle();
  check(loading() && selectorShown() && lacks("Rules:", "rules-alpha", "rules-bravo"), "B loading shows no stale or early world UI");

  // 3. Back to A with its loader still pending.
  show("alpha");
  await settle();
  check(loading() && lacks("Rules:", "rules-bravo"), "A pending again shows fallback only");
  check(requests.length === 0 && live.size === 0, "No experience mounted and no board requested while loaders pend");

  // 4. A's loader resolves: A mounts, its board is requested and stays loading.
  loaders.alpha.resolve(loaded);
  await until(() => requests.length === 1, "first A board request");
  await until(() => ui().includes("Board loading"), "A board loading");
  check(ui().includes("rules-alpha") && lacks("rules-bravo", "alpha-first") && live.size === 1, "A shows its own rules and no scores yet");

  // 5. Switch to B (loader still pending): A unmounts, its request is aborted, nothing from A shows.
  show("bravo");
  await until(() => live.size === 0, "A unmounted");
  check(requests[0].signal.aborted && loading() && lacks("rules-alpha", "Board loading", "Alpha points"), "B pending: A gone, request aborted, fallback shown");

  // 6. Back to A (loader already resolved): a new instance, a second request, no data from the first.
  show("alpha");
  await until(() => requests.length === 2, "second A board request");
  check(!requests[1].signal.aborted && requests[0].signal.aborted && ui().includes("Board loading") && live.size === 1, "Newest A instance is loading with a live request");

  // 7. Resolve out of order: newest board, then B's stale loader, then A's stale board.
  requests[1].respond("alpha-second", 2);
  await until(() => ui().includes("Alpha points alpha-second = 2"), "newest A board shown");
  loaders.bravo.resolve(loaded);
  await settle();
  check(lacks("rules-bravo", "Bravo points") && live.size === 1 && requests.length === 2, "Late B loader mounts nothing, requests nothing and leaves A visible");
  requests[0].respond("alpha-first", 1);
  await settle();
  check(lacks("alpha-first") && ui().includes("alpha-second = 2") && ui().includes("rules-alpha"), "Stale A board never replaces the newest board");

  // 8. Visit B now that it is loaded: only B's rules and scores, never A's.
  show("bravo");
  await until(() => requests.length === 3, "B board request");
  check(ui().includes("rules-bravo") && ui().includes("Board loading") && lacks("rules-alpha", "alpha-second", "Alpha points"), "B shows its own rules and loading, no A data");
  requests[2].respond("bravo-first", 7);
  await until(() => ui().includes("Bravo points bravo-first = 7"), "B board shown");
  check(lacks("rules-alpha", "alpha-second", "alpha-first", "Alpha points") && live.size === 1, "B shows only B rules and scores");

  // 9. Unmount while a request is pending and the loader's late response arrives afterwards.
  show("alpha");
  await until(() => requests.length === 4, "fourth board request");
  const last = requests[3];
  root.unmount();
  check(live.size === 0 && last.signal.aborted && ui() === "", "Unmount clears every instance, aborts the pending request and empties the page");
  last.respond("alpha-after-unmount", 9);
  await settle();
  check(ui() === "" && live.size === 0, "Late response after unmount renders nothing");
  check(requests.every(r => r.signal.aborted), "Every request was aborted by its instance's unmount or replacement");
}

const output = document.createElement("pre");
output.id = "result";
document.body.append(output);
const report = (status: "PASS" | "FAIL", detail: string) => {
  document.title = status;
  output.textContent = `${status}\n${detail}`;
  (window as unknown as { __WORLD_SWITCH__: unknown }).__WORLD_SWITCH__ = { status, detail, events };
};
const errors: string[] = [];
window.addEventListener("error", event => errors.push(String(event.message)));
window.addEventListener("unhandledrejection", event => errors.push(String(event.reason)));

run().then(
  async () => {
    await settle();
    if (errors.length > 0) report("FAIL", `Uncaught errors: ${errors.join("; ")}`);
    else report("PASS", `${requests.length} requests, events: ${events.join(", ")}`);
  },
  error => report("FAIL", error instanceof Error ? error.message : String(error)),
);
