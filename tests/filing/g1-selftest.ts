// Stack-free checks of the G1 filing harness. Touches no Supabase stack, Docker daemon or database:
//   pnpm exec tsx --conditions=react-server tests/filing/g1-selftest.ts
// Every input is synthetic except the repository's own files and this process's real environment, which the
// production handler reads for its write guard. The rehearsal at the end runs the live cases against an
// in-memory stand-in for PostgREST: it checks the harness's own plumbing and is not evidence of filing.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { filePost, type FilingPorts } from "../../app/api/runs/filing-core";
import { DEFAULT_INCENTIVES } from "../../lib/sim/types";
import { CLEAN_CITY_FILING_OPEN } from "../../lib/worlds/catalog";
import { DEFAULT_POLICY } from "../../lib/worlds/clean-city/types";
import { RELEASED_SERVER_REGISTRY } from "../../lib/worlds/server";
import { utcWindow } from "../../lib/worlds/utc";
import { writesEnabled } from "../../lib/writeGuard";
import {
  CITY_BODY, GUARD_BODY, REPO, VERSION_BODY, boardFor, diagnostic, micros, newIdentity, receiptFor, redact, runCases, sameJson,
  type StoredRow,
} from "./g1-harness";
import {
  API_ORIGIN, FORBIDDEN_ENV, FORBIDDEN_MIGRATION, MIGRATIONS, PROJECT, Refused, checkContainers, checkEnv, checkStackConfig,
  checkStatus, childEnv, parseJsonc, preflight, type Env, type Exec,
} from "./g1-preflight";
import { BODY_LIMIT, guardedFetch, loadProductionHandlers, startServer } from "./g1-server";

const ANON = "synthetic-anon-key-0123456789-abcdefghijklmnopqrstuvwxyz";
const SERVICE = "synthetic-service-key-0123456789-abcdefghijklmnopqrstuvwxyz";
const SYNTHETIC = [ANON, SERVICE];
/** A valid City filing, apart from the fields it shares with the Depot's. */
const CITY_FILING = { world: "clean-city", scenario: "daily", memos: [{ tick: 0, incentives: DEFAULT_POLICY }] };

let failed = 0;
async function test(name: string, body: () => void | Promise<void>) {
  try {
    await body();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}: ${redact(error instanceof Error ? error.message : "unknown error", SYNTHETIC).slice(0, 600)}`);
  }
}
const refusal = (message: RegExp) => (error: unknown) =>
  error instanceof Refused && message.test(error.message) && !SYNTHETIC.some(key => error.message.includes(key));

// ─── Synthetic stack directories ─────────────────────────────────────────────
const scratch = mkdtempSync(join(tmpdir(), "gd-g1-selftest-"));
const repoMigrations = join(REPO, "supabase", "migrations");
// The documented copy: the repository's config with the project and port substitutions applied.
const isolatedConfig = readFileSync(join(REPO, "supabase", "config.jsonc"), "utf8")
  .replaceAll("bad_incentives", PROJECT).replace(/5432(\d)/g, "5742$1");
let stacks = 0;
function stackDir(change: { config?: (text: string) => string; migrations?: (directory: string) => void } = {}) {
  const root = join(scratch, `stack-${stacks++}`);
  const migrations = join(root, "supabase", "migrations");
  mkdirSync(migrations, { recursive: true });
  writeFileSync(join(root, "supabase", "config.jsonc"), (change.config ?? (text => text))(isolatedConfig));
  for (const name of MIGRATIONS) copyFileSync(join(repoMigrations, name), join(migrations, name));
  change.migrations?.(migrations);
  return root;
}

// ─── Synthetic Docker and CLI output ─────────────────────────────────────────
type Ports = Record<string, { HostIp: string; HostPort: string }[] | null>;
const container = (name: string, ports: Ports, extra: Record<string, unknown> = {}) => ({
  Id: randomUUID().replaceAll("-", "").repeat(2), Name: `/${name}`, State: { Running: true, Status: "running" },
  HostConfig: { NetworkMode: PROJECT }, NetworkSettings: { Ports: ports }, ...extra,
});
const loopback = (port: number) => [{ HostIp: "127.0.0.1", HostPort: String(port) }];
type MailService = "mailpit" | "inbucket";
const mailName = (service: MailService) => `supabase_${service}_${PROJECT}`;
const healthyContainers = (mail: MailService = "mailpit") => [
  container(`supabase_db_${PROJECT}`, { "5432/tcp": loopback(57422) }),
  container(`supabase_kong_${PROJECT}`, { "8000/tcp": loopback(57421), "8443/tcp": null }),
  container(mailName(mail), { "8025/tcp": loopback(57424), "1025/tcp": null }),
  container(`supabase_auth_${PROJECT}`, { "9999/tcp": null }),
  container(`supabase_rest_${PROJECT}`, {}),
  container("supabase_db_gd-m6-isolated", { "5432/tcp": loopback(56422) }),
  container("unrelated-web", { "80/tcp": [{ HostIp: "0.0.0.0", HostPort: "8080" }] }),
];
const healthyStatus = () => ({
  API_URL: API_ORIGIN, REST_URL: `${API_ORIGIN}/rest/v1`, GRAPHQL_URL: `${API_ORIGIN}/graphql/v1`,
  DB_URL: "postgresql://postgres:postgres@127.0.0.1:57422/postgres", MAILPIT_URL: "http://127.0.0.1:57424",
  PUBLISHABLE_KEY: "synthetic-publishable", SECRET_KEY: "synthetic-secret", JWT_SECRET: "synthetic-jwt-secret",
  ANON_KEY: ANON, SERVICE_ROLE_KEY: SERVICE,
});
type FakeExec = Exec & { calls: string[][] };
const CONTEXT_INSPECT = ["docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"];
function fakeExec(options: {
  containers?: unknown[]; status?: unknown; statusText?: string; statusCode?: number; psCode?: number; contextHost?: string; contextCode?: number;
} = {}): FakeExec {
  const containers = (options.containers ?? healthyContainers()) as ReturnType<typeof container>[];
  const calls: string[][] = [];
  const exec: Exec = async (file, args) => {
    calls.push([file, ...args]);
    if (file === "docker" && args[0] === "context" && args[1] === "inspect") {
      return { code: options.contextCode ?? 0, stdout: options.contextHost ?? "unix:///synthetic/docker.sock\n" };
    }
    if (file === "docker" && args[0] === "ps") {
      return { code: options.psCode ?? 0, stdout: containers.map(({ Id }) => Id).join("\n") + "\n" };
    }
    if (file === "docker" && args[0] === "inspect") {
      // What the format template asks for, and nothing else: one line for each container.
      const lines = containers.filter(({ Id }) => args.includes(Id)).map(({ Name, State, HostConfig, NetworkSettings }) =>
        JSON.stringify({ Name, State, HostConfig: { NetworkMode: HostConfig.NetworkMode }, NetworkSettings: { Ports: NetworkSettings.Ports } }));
      return { code: 0, stdout: lines.map(line => `${line}\n`).join("") };
    }
    if (file === "supabase" && args[0] === "status") {
      return { code: options.statusCode ?? 0, stdout: options.statusText ?? JSON.stringify(options.status ?? healthyStatus()) };
    }
    throw new Error(`unexpected command ${file}`);
  };
  return Object.assign(exec, { calls });
}
const cleanEnv: Env = { PATH: "/usr/bin", HOME: "/synthetic/home" };
const without = (containers: unknown[], name: string) => (containers as { Name: string }[]).filter(item => item.Name !== `/${name}`);

// ─── An in-memory stand-in for PostgREST, for the rehearsal only ─────────────
type Stand = Record<string, unknown> & StoredRow & { shift_date: string; sim_version: number; player_hash: string | null };
async function startStandIn(date: string, tamper: boolean) {
  let filings = 0;
  const stamp = () => `${date}T10:00:00.${String(500000 + filings++).replace(/0+$/, "")}+00:00`;
  const seeded = (nickname: string, profit: number, robot_credits: number, first_attempt: boolean): Stand => ({
    id: randomUUID(), shift_date: date, sim_version: 3, seed: 1, nickname, player_hash: `seeded-${nickname.toLowerCase()}`, ip_hash: null,
    first_attempt, memos: [{ tick: 0, incentives: DEFAULT_INCENTIVES }], profit, robot_credits, ledger: {}, stats: {}, loopholes: [],
    created_at: stamp(),
  });
  const runs: Stand[] = [
    seeded("Seeded High", 1_000_000, 10, true), seeded("seeded high", 999_999, 11, false),
    seeded("Seeded Low", -1_000_000, 500, true), seeded("Seeded Tie", -1_000_000, 400, true),
  ];
  /** Every contest other than the Depot daily, as `file_run_v3` stores it: with its `world_id` and `scenario`. */
  const contestRuns: Stand[] = [];
  const json = (response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    response.writeHead(status, { "content-type": "application/json", ...headers });
    response.end(body === undefined ? undefined : JSON.stringify(body));
  };
  const text = (request: IncomingMessage) => new Promise<string>(done => {
    let body = "";
    request.on("data", chunk => { body += chunk; });
    request.on("end", () => done(body));
  });
  /** Every RPC and table request that passed the key check, in arrival order. */
  const requests: { path: string; body: Record<string, unknown> }[] = [];
  const server = createServer((request, response) => {
    void (async () => {
      if (request.headers.apikey !== SERVICE || request.headers.authorization !== `Bearer ${SERVICE}`) return json(response, 401, { code: "401" });
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const path = url.pathname.replace(/^\/rest\/v1\//, "");
      const body = request.method === "POST" ? JSON.parse(await text(request)) as Record<string, unknown> : {};
      requests.push({ path, body });
      if (path === "rpc/run_gate_v3") return json(response, 200, { conflicting_owner: null, recent_count: 0 });
      if (path === "rpc/file_run_v3") {
        const filing = body.p_run as Stand & { world_id: string; scenario: string };
        const depot = filing.world_id === "depot" && filing.scenario === "daily";
        const store = depot ? runs : contestRuns;
        const board = store.filter(row => row.shift_date === filing.shift_date && row.sim_version === filing.sim_version
          && (depot || (row.world_id === filing.world_id && row.scenario === filing.scenario)));
        const row: Stand = {
          ...filing, id: randomUUID(), created_at: stamp(), profit: filing.profit + (tamper ? 1 : 0),
          first_attempt: filing.player_hash !== null && !board.some(other => other.player_hash === filing.player_hash),
        };
        if (depot) {
          delete row.world_id;
          delete row.scenario;
        }
        store.push(row);
        board.push(row);
        const own = filing.nickname.toLowerCase();
        return json(response, 200, {
          rank: 1 + new Set(board.filter(other => other.profit > filing.profit && other.nickname.toLowerCase() !== own)
            .map(other => other.nickname.toLowerCase())).size,
          totalRuns: board.length, lowerRuns: board.filter(other => other.profit < filing.profit).length, firstAttempt: row.first_attempt,
        });
      }
      if (path === "rpc/board_rows") {
        const board = runs.filter(row => row.shift_date === body.p_date && row.sim_version === body.p_version);
        return json(response, 200, boardFor(board, body.p_board as "top" | "shame" | "firstTry").map(row => {
          const { id, nickname, profit, robot_credits, loopholes, memos, created_at } = row as Stand & { memos: unknown[] };
          return { id, nickname, profit, robot_credits, loopholes, memos: memos.slice(-1), created_at };
        }));
      }
      if (path !== "runs" && path !== "contest_runs" && path !== "loophole_stats") return json(response, 404, { code: "PGRST205" });
      let rows = path === "runs" ? [...runs] : path === "contest_runs" ? [...contestRuns] : [];
      for (const [name, value] of url.searchParams) {
        if (["select", "order", "limit", "offset"].includes(name)) continue;
        if (!value.startsWith("eq.")) return json(response, 400, { code: "PGRST100" });
        rows = rows.filter(row => String(row[name]) === value.slice(3));
      }
      rows.sort((a, b) => a.id < b.id ? -1 : 1);
      const total = rows.length, offset = Number(url.searchParams.get("offset") ?? 0);
      const page = rows.slice(offset, offset + Number(url.searchParams.get("limit") ?? 1000));
      const select = (url.searchParams.get("select") ?? "*").split(",").map(column => column.trim());
      const range = { "content-range": `${page.length ? `${offset}-${offset + page.length - 1}` : "*"}/${total}` };
      if (request.method === "HEAD") return json(response, 200, undefined, range);
      return json(response, 200, select[0] === "*" ? page : page.map(row => Object.fromEntries(select.map(column => [column, row[column]]))), range);
    })().catch(() => json(response, 500, { code: "XX000" }));
  });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", () => done()));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, runs, contestRuns, requests,
    close: () => new Promise<void>(done => {
      server.close(() => done());
      server.closeAllConnections();
    }),
  };
}

async function main() {
  try {
    checkEnv(process.env);
  } catch (error) {
    console.log(`REFUSED ${error instanceof Error ? error.message : "unknown error"}`);
    return 2;
  }
  const today = utcWindow(new Date()).today;
  const depotFiling = {
    simVersion: 3, nickname: "G1 selftest", date: today, player: "selftest_player_0001",
    memos: [{ tick: 0, incentives: DEFAULT_INCENTIVES }],
  };
  const posted = (body: unknown): RequestInit => ({
    method: "POST", headers: { "content-type": "application/json", "x-vercel-forwarded-for": "2001:db8:1234:5678::5" }, body: JSON.stringify(body),
  });

  console.log("# write guard");
  await test("writesEnabled is true only for VERCEL=1 with VERCEL_ENV=production (synthetic objects)", () => {
    assert.equal(writesEnabled({ NODE_ENV: "test", VERCEL: "1", VERCEL_ENV: "production" }), true);
    const closed: Record<string, string>[] = [
      {}, { VERCEL: "1" }, { VERCEL_ENV: "production" }, { VERCEL: "1", VERCEL_ENV: "preview" }, { VERCEL: "1", VERCEL_ENV: "development" },
      { VERCEL: "1", VERCEL_ENV: "Production" }, { VERCEL: "true", VERCEL_ENV: "production" }, { VERCEL: "0", VERCEL_ENV: "production" },
    ];
    for (const env of closed) assert.equal(writesEnabled({ NODE_ENV: "production", ...env }), false, JSON.stringify(env));
  });

  console.log("# preflight");
  await test("passes on a synthetic healthy stack and runs only the four read-only commands", async () => {
    const exec = fakeExec(), stack = stackDir();
    assert.deepEqual(await preflight({ env: cleanEnv, exec, stack, repo: REPO }), { anonKey: ANON, serviceKey: SERVICE });
    assert.deepEqual(exec.calls.map(call => call.slice(0, 2)), [["docker", "context"], ["docker", "ps"], ["docker", "inspect"], ["supabase", "status"]]);
    assert.deepEqual(exec.calls[0], CONTEXT_INSPECT);
    assert.deepEqual(exec.calls[1], ["docker", "ps", "--no-trunc", "--format", "{{.ID}}"]);
    assert.deepEqual(exec.calls[2].slice(0, 5), ["docker", "inspect", "--type", "container", "--format"]);
    // The template asks for no environment: no `Env`, and no `Config` object. `HostConfig` is the one name that contains the word.
    const template = exec.calls[2][5];
    assert.doesNotMatch(template, /Env/);
    assert.doesNotMatch(template.replaceAll("HostConfig", ""), /Config/);
    assert.deepEqual(template.match(/\{\{[^}]*\}\}/g), [
      "{{json .Name}}", "{{json .State.Running}}", "{{json .State.Status}}", "{{json .HostConfig.NetworkMode}}", "{{json .NetworkSettings.Ports}}",
    ]);
    assert.ok(exec.calls[2].slice(6).every(id => /^[0-9a-f]{64}$/.test(id)));
    assert.equal(exec.calls[2].length, 6 + healthyContainers().length);
    assert.equal(exec.calls[3][0], "supabase");
    assert.deepEqual([exec.calls[3][1], exec.calls[3][2], ...exec.calls[3].slice(4)], ["status", "--workdir", "-o", "json"]);
    assert.ok(exec.calls[3][3].endsWith("stack-0"));
  });
  const WITHHELD = /^The Docker context does not use a local unix socket \(value withheld\)$/;
  const contextRefusals: [string, string][] = [
    ["an ssh endpoint", "ssh://user@192.0.2.1"], ["a tcp endpoint", "tcp://192.0.2.1:2375"], ["a named pipe", "npipe:////./pipe/docker_engine"],
    ["a relative unix path", "unix://relative"], ["an empty endpoint", ""], ["a socket path with a space in it", "unix:///synthetic/a b.sock"],
    ["an endpoint with a newline inside it", "unix:///synthetic/docker.sock\ntcp://192.0.2.1:2375"], ["output that is only whitespace", " \t\n"],
  ];
  for (const [label, host] of contextRefusals) {
    await test(`refuses a Docker context with ${label}, withholds it, and runs nothing after`, async () => {
      // As given, and as the CLI prints it: with a line break after it.
      for (const contextHost of [host, `${host}\n`]) {
        const exec = fakeExec({ contextHost });
        let message = "";
        await assert.rejects(preflight({ env: cleanEnv, exec, stack: stackDir(), repo: REPO }), error => {
          message = error instanceof Error ? error.message : "";
          return refusal(WITHHELD)(error);
        });
        for (const part of host.split(/\s+/).filter(Boolean)) assert.ok(!message.includes(part), "the endpoint reached the refusal");
        assert.deepEqual(exec.calls, [CONTEXT_INSPECT]);
      }
    });
  }
  await test("refuses when the Docker context can't be read, and runs nothing after", async () => {
    const exec = fakeExec({ contextCode: 1 });
    await assert.rejects(preflight({ env: cleanEnv, exec, stack: stackDir(), repo: REPO }), (error: unknown) =>
      refusal(/^docker context inspect unavailable \(exit 1\)$/)(error) && !(error as Error).message.includes("synthetic"));
    assert.deepEqual(exec.calls, [CONTEXT_INSPECT]);
  });
  for (const [label, contextHost] of [["printed with a line break", "unix:///synthetic/docker.sock\n"], ["given without one", "unix:///var/run/docker.sock"]]) {
    await test(`accepts a local socket ${label}, asked for before any other command`, async () => {
      const exec = fakeExec({ contextHost });
      assert.deepEqual(await preflight({ env: cleanEnv, exec, stack: stackDir(), repo: REPO }), { anonKey: ANON, serviceKey: SERVICE });
      assert.equal(exec.calls.length, 4);
      assert.deepEqual(exec.calls[0], CONTEXT_INSPECT);
      assert.deepEqual(exec.calls.slice(1).map(call => call.slice(0, 2)), [["docker", "ps"], ["docker", "inspect"], ["supabase", "status"]]);
    });
  }
  await test("parses the repository's config.jsonc (comments, trailing commas, URLs in strings)", () => {
    const config = parseJsonc(readFileSync(join(REPO, "supabase", "config.jsonc"), "utf8")) as Record<string, Record<string, unknown>>;
    assert.equal(config.project_id, "bad_incentives");
    assert.equal(config.api.port, 54321);
    assert.equal(config.auth.site_url, "http://127.0.0.1:3000");
    assert.throws(() => checkStackConfig(readFileSync(join(REPO, "supabase", "config.jsonc"), "utf8")), refusal(/project_id/));
  });
  for (const name of FORBIDDEN_ENV) {
    await test(`refuses ${name} in the environment, by name, before any command`, async () => {
      const exec = fakeExec();
      await assert.rejects(preflight({ env: { ...cleanEnv, [name]: SERVICE }, exec, stack: stackDir(), repo: REPO }), refusal(new RegExp(`\\b${name}\\b`)));
      await assert.rejects(preflight({ env: { ...cleanEnv, [name]: "" }, exec, stack: stackDir(), repo: REPO }), refusal(new RegExp(`\\b${name}\\b`)));
      assert.equal(exec.calls.length, 0);
    });
  }
  /** Refused by `preflight` with exactly this message, before any command. `secret` is what must not be quoted. */
  const refusedFirst = async (change: { env?: Env; execArgv?: readonly string[] }, message: string, secret: readonly string[]) => {
    const exec = fakeExec();
    let caught = "";
    await assert.rejects(preflight({ env: cleanEnv, execArgv: [], ...change, exec, stack: stackDir(), repo: REPO }), error => {
      caught = error instanceof Error ? error.message : "";
      return error instanceof Refused;
    });
    assert.equal(caught, message);
    for (const part of secret) assert.ok(!caught.includes(part), "the value reached the refusal");
    assert.equal(exec.calls.length, 0);
  };
  await test("refuses NODE_USE_ENV_PROXY whatever it is set to, before any command", async () => {
    for (const value of ["", "0", "1"]) {
      await refusedFirst(
        { env: { ...cleanEnv, NODE_USE_ENV_PROXY: value } },
        "Unset NODE_USE_ENV_PROXY: the harness takes no hosted or service setting from its environment", [],
      );
    }
  });
  const nodeOptions: [string, string][] = [
    ["the proxy flag", "--use-env-proxy"], ["the proxy flag with underscores", "--use_env_proxy"],
    ["the proxy flag in double quotes", '"--use-env-proxy"'], ["the proxy flag in single quotes", "'--use-env-proxy'"],
    ["the proxy flag split by a tab", "--use-env-\tproxy"], ["an option that names no proxy", "--max-old-space-size=4096"],
  ];
  for (const [label, value] of nodeOptions) {
    await test(`refuses NODE_OPTIONS holding ${label}, by name, before any command`, async () => {
      await refusedFirst({ env: { ...cleanEnv, NODE_OPTIONS: value } }, "Unset NODE_OPTIONS: the harness runs Node without inherited options", [value, "proxy", "4096"]);
      assert.throws(() => checkEnv({ ...cleanEnv, NODE_OPTIONS: value }, []), refusal(/^Unset NODE_OPTIONS\b/));
    });
  }
  const proxyArgv: [string, string[]][] = [
    ["indirect config", ["--experimental-config-file=synthetic.json"]], ["default config", ["--experimental-default-config-file"]],
    ["the proxy flag", ["--use-env-proxy"]], ["the proxy flag with underscores", ["--use_env_proxy"]],
    ["the proxy flag after another option", ["--conditions=react-server", "--use-env-proxy=1"]],
    ["the proxy flag split by a tab", ["--use-env-\tproxy"]], ["the proxy flag broken up by a backslash", ["--use-env-pr\\oxy"]],
    ["the proxy flag broken up by quotes", ["--use-env-p'r'oxy"]],
  ];
  for (const [label, execArgv] of proxyArgv) {
    await test(`refuses Node started with ${label}, withholds it, and runs no command`, async () => {
      await refusedFirst({ execArgv }, "Node was started with a proxy option (value withheld)", execArgv);
      assert.throws(() => checkEnv(cleanEnv, execArgv), refusal(/^Node was started with a proxy option/));
    });
  }
  await test("accepts a blank NODE_OPTIONS and Node options that name no proxy", async () => {
    for (const change of [{ env: { ...cleanEnv, NODE_OPTIONS: "  " } }, { env: { ...cleanEnv, NODE_OPTIONS: "" } }, { execArgv: ["--conditions=react-server"] }]) {
      const exec = fakeExec();
      assert.deepEqual(await preflight({ env: cleanEnv, execArgv: [], ...change, exec, stack: stackDir(), repo: REPO }), { anonKey: ANON, serviceKey: SERVICE });
      assert.equal(exec.calls.length, 4);
    }
  });
  await test("refuses a remote DOCKER_HOST, and gives child commands a minimal environment", () => {
    assert.throws(() => checkEnv({ ...cleanEnv, DOCKER_HOST: "tcp://192.0.2.1:2375" }), refusal(/DOCKER_HOST/));
    checkEnv({ ...cleanEnv, DOCKER_HOST: "unix:///synthetic/docker.sock" });
    const child = childEnv({ ...cleanEnv, DOCKER_HOST: "unix:///synthetic/docker.sock", DOCKER_CONTEXT: "other", SUPABASE_STACK: "other", SUPABASE_ACCESS_TOKEN: SERVICE, RATE_LIMIT_SECRET: SERVICE });
    assert.deepEqual(Object.keys(child).sort(), ["DOCKER_HOST", "DO_NOT_TRACK", "HOME", "PATH", "SUPABASE_NO_UPDATE_NOTIFIER", "SUPABASE_TELEMETRY_DISABLED"]);
  });
  const stackRefusals: [string, Parameters<typeof stackDir>[0], RegExp][] = [
    ["the wrong project id", { config: text => text.replace(PROJECT, "gd-m6-isolated") }, /project_id is not gd-g1-isolated/],
    ["the repository's own project id", { config: text => text.replace(PROJECT, "bad_incentives") }, /project_id/],
    ["API port 57420", { config: text => text.replace('"port": 57421', '"port": 57420') }, /api\.port is not 57421/],
    ["API port 54321", { config: text => text.replace('"port": 57421', '"port": 54321') }, /api\.port is not 57421/],
    ["database port 5432", { config: text => text.replace('"port": 57422', '"port": 5432') }, /db\.port is not 57422/],
    ["mail port 54324", { config: text => text.replace('"port": 57424', '"port": 54324') }, /mail inbox port is not 57424/],
    ["a config that is not JSONC", { config: () => "project_id = \"gd-g1-isolated\"" }, /could not be parsed/],
    ["an extra migration file", { migrations: directory => writeFileSync(join(directory, "20261214000000_extra.sql"), "select 1;\n") }, /unexpected entry/],
    ["the account migration", { migrations: directory => writeFileSync(join(directory, FORBIDDEN_MIGRATION), "select 1;\n") }, /account_history/],
    ["a missing migration", { migrations: directory => unlinkSync(join(directory, MIGRATIONS[5])) }, /missing 20261212000000_ip_rate_limit\.sql/],
    ["a changed migration", { migrations: directory => appendFileSync(join(directory, MIGRATIONS[6]), "\n") }, /20261212040211_contest_boards\.sql differs/],
    ["a missing retirement migration", { migrations: directory => unlinkSync(join(directory, MIGRATIONS[7])) }, /missing 20261214055147_retire_legacy_writers\.sql/],
    ["a changed retirement migration", { migrations: directory => appendFileSync(join(directory, MIGRATIONS[7]), "\n") }, /20261214055147_retire_legacy_writers\.sql differs/],
  ];
  await test("expects exactly eight migrations, ending with the legacy writer retirement", () => {
    assert.equal(MIGRATIONS.length, 8);
    assert.equal(MIGRATIONS[MIGRATIONS.length - 1], "20261214055147_retire_legacy_writers.sql");
  });
  for (const [label, change, message] of stackRefusals) {
    await test(`refuses ${label}, before any command`, async () => {
      const exec = fakeExec();
      await assert.rejects(preflight({ env: cleanEnv, exec, stack: stackDir(change), repo: REPO }), refusal(message));
      assert.equal(exec.calls.length, 0);
    });
  }
  await test("refuses a relative, missing or in-repository stack path", async () => {
    const exec = fakeExec();
    for (const [stack, message] of [
      [undefined, /absolute path/], ["stack", /absolute path/], [join(scratch, "absent"), /existing directory/],
      [REPO, /outside the repository/], [join(REPO, "supabase"), /outside the repository/],
    ] as const) await assert.rejects(preflight({ env: cleanEnv, exec, stack, repo: REPO }), refusal(message));
    assert.equal(exec.calls.length, 0);
  });
  const dockerRefusals: [string, unknown[], RegExp][] = [
    ["an unknown container publishing 57421", [...healthyContainers(), container("stranger", { "80/tcp": loopback(57421) })], /stranger is outside gd-g1-isolated/],
    ["another project publishing 57422 on all interfaces", [...healthyContainers(), container("supabase_db_other", { "5432/tcp": [{ HostIp: "0.0.0.0", HostPort: "57422" }] })], /outside gd-g1-isolated/],
    ["a non-loopback binding", [...without(healthyContainers(), `supabase_kong_${PROJECT}`), container(`supabase_kong_${PROJECT}`, { "8000/tcp": [{ HostIp: "0.0.0.0", HostPort: "57421" }] })], /other than 127\.0\.0\.1/],
    ["an IPv6 wildcard binding", [...without(healthyContainers(), `supabase_db_${PROJECT}`), container(`supabase_db_${PROJECT}`, { "5432/tcp": [...loopback(57422), { HostIp: "::", HostPort: "57422" }] })], /other than 127\.0\.0\.1/],
    ["a project container publishing another port", [...healthyContainers(), container(`supabase_studio_${PROJECT}`, { "3000/tcp": loopback(57423) })], /not its own/],
    ["a database container that is not running", [...without(healthyContainers(), `supabase_db_${PROJECT}`), container(`supabase_db_${PROJECT}`, { "5432/tcp": loopback(57422) }, { State: { Running: false, Status: "exited" } })], /Container supabase_db_gd-g1-isolated is not running/],
    ["a missing database container", without(healthyContainers(), `supabase_db_${PROJECT}`), /No database container of gd-g1-isolated is running \(expected supabase_db_gd-g1-isolated\)/],
    ["a kong container that publishes nothing", [...without(healthyContainers(), `supabase_kong_${PROJECT}`), container(`supabase_kong_${PROJECT}`, { "8000/tcp": null })], /Container supabase_kong_gd-g1-isolated does not publish 127\.0\.0\.1:57421/],
    ["a project container on the host network", [...healthyContainers(), container(`supabase_vector_${PROJECT}`, {}, { HostConfig: { NetworkMode: "host" } })], /host network/],
    ["no mail container under either name", without(healthyContainers(), mailName("mailpit")), /No mail container of gd-g1-isolated is running \(expected supabase_mailpit_gd-g1-isolated or supabase_inbucket_gd-g1-isolated\)/],
    ["a mail container under another name", [...without(healthyContainers(), mailName("mailpit")), container(`supabase_mail_${PROJECT}`, { "8025/tcp": loopback(57424) })], /supabase_mail_gd-g1-isolated publishes a port that is not its own/],
    ["two mail containers when one publishes nothing", [...healthyContainers("mailpit"), container(mailName("inbucket"), { "8025/tcp": null })], /Container supabase_inbucket_gd-g1-isolated does not publish 127\.0\.0\.1:57424/],
  ];
  for (const mail of ["mailpit", "inbucket"] as const) {
    const name = mailName(mail), rest = without(healthyContainers(mail), name);
    const named = (text: string) => new RegExp(`Container ${name} ${text}`);
    dockerRefusals.push(
      [`the ${mail} container on a non-loopback address`, [...rest, container(name, { "8025/tcp": [{ HostIp: "0.0.0.0", HostPort: "57424" }] })], named("publishes a port on an address other than 127\\.0\\.0\\.1")],
      [`the ${mail} container on loopback and an IPv6 wildcard`, [...rest, container(name, { "8025/tcp": [...loopback(57424), { HostIp: "::", HostPort: "57424" }] })], named("publishes a port on an address other than 127\\.0\\.0\\.1")],
      [`the ${mail} container on the wrong port`, [...rest, container(name, { "8025/tcp": loopback(54324) })], named("publishes a port that is not its own")],
      [`the ${mail} container on the API's port`, [...rest, container(name, { "8025/tcp": loopback(57421) })], named("publishes a port that is not its own")],
      [`the ${mail} container with a second published port`, [...rest, container(name, { "8025/tcp": loopback(57424), "1025/tcp": loopback(57425) })], named("publishes a port that is not its own")],
      [`the ${mail} container when it is not running`, [...rest, container(name, { "8025/tcp": loopback(57424) }, { State: { Running: false, Status: "exited" } })], named("is not running")],
      [`the ${mail} container when it is paused`, [...rest, container(name, { "8025/tcp": loopback(57424) }, { State: { Running: true, Status: "paused" } })], named("is not running")],
      [`the ${mail} container when it publishes nothing`, [...rest, container(name, { "8025/tcp": null })], named("does not publish 127\\.0\\.0\\.1:57424")],
    );
  }
  for (const mail of ["mailpit", "inbucket"] as const) {
    await test(`accepts ${mailName(mail)} as the mail container on 127.0.0.1:57424`, async () => {
      const containers = healthyContainers(mail);
      checkContainers(containers);
      const exec = fakeExec({ containers });
      assert.deepEqual(await preflight({ env: cleanEnv, exec, stack: stackDir(), repo: REPO }), { anonKey: ANON, serviceKey: SERVICE });
      assert.equal(exec.calls.length, 4);
    });
  }
  for (const [label, containers, message] of dockerRefusals) {
    await test(`refuses ${label}, before reading status`, async () => {
      const exec = fakeExec({ containers });
      await assert.rejects(preflight({ env: cleanEnv, exec, stack: stackDir(), repo: REPO }), refusal(message));
      assert.ok(exec.calls.every(([file]) => file === "docker"));
      assert.throws(() => checkContainers(containers), refusal(message));
    });
  }
  await test("refuses when Docker is unavailable or nothing is running", async () => {
    await assert.rejects(preflight({ env: cleanEnv, exec: fakeExec({ psCode: -1 }), stack: stackDir(), repo: REPO }), refusal(/docker ps unavailable \(exit -1\)/));
    await assert.rejects(preflight({ env: cleanEnv, exec: fakeExec({ containers: [] }), stack: stackDir(), repo: REPO }), refusal(/No container is running/));
  });
  await test("refuses Docker output that is not ID lines or one JSON object per line, before reading status", async () => {
    const garbled = (command: string, stdout: string) => {
      const healthy = fakeExec();
      const exec: Exec = async (file, args) => {
        const result = await healthy(file, args);
        return file === "docker" && args[0] === command ? { code: 0, stdout } : result;
      };
      return Object.assign(exec, { calls: healthy.calls });
    };
    const cases: [string, string, RegExp][] = [
      ["ps", `${JSON.stringify({ ID: "0".repeat(64) })}\n`, /^docker ps returned an unreadable container ID$/],
      ["ps", `${"0".repeat(64)} \n`, /^docker ps returned an unreadable container ID$/],
      ["inspect", `[\n  ${JSON.stringify(healthyContainers()[0])}\n]\n`, /^docker inspect output could not be parsed$/],
      ["inspect", "{\"Name\":\n", /^docker inspect output could not be parsed$/],
      ["inspect", "[]\n", /^docker inspect returned an unreadable container$/],
    ];
    for (const [command, stdout, message] of cases) {
      const exec = garbled(command, stdout);
      await assert.rejects(preflight({ env: cleanEnv, exec, stack: stackDir(), repo: REPO }), refusal(message));
      assert.ok(exec.calls.every(([file]) => file === "docker"));
    }
  });
  const statusRefusals: [string, Parameters<typeof fakeExec>[0], RegExp][] = [
    ["a failed `status -o json`", { statusCode: 1 }, /^status unavailable \(exit 1\)$/],
    ["status output that is not JSON", { statusText: `Stopped services: []\n${JSON.stringify(healthyStatus())}` }, /status unavailable/],
    ["the default API port", { status: { ...healthyStatus(), API_URL: "http://127.0.0.1:54321" } }, /API_URL is not http:\/\/127\.0\.0\.1:57421/],
    ["an API on localhost", { status: { ...healthyStatus(), API_URL: "http://localhost:57421" } }, /API_URL/],
    ["a missing API_URL", { status: { ...healthyStatus(), API_URL: undefined } }, /API_URL/],
    ["a hosted API", { status: { ...healthyStatus(), API_URL: "https://project.supabase.co" } }, /API_URL/],
    ["a database on another port", { status: { ...healthyStatus(), DB_URL: "postgresql://postgres:postgres@127.0.0.1:54322/postgres" } }, /DB_URL is not 127\.0\.0\.1:57422/],
    ["a database on another host", { status: { ...healthyStatus(), DB_URL: "postgresql://postgres:postgres@db.example.test:57422/postgres" } }, /DB_URL/],
    ["a missing mail inbox", { status: { ...healthyStatus(), MAILPIT_URL: undefined } }, /mail inbox is not 127\.0\.0\.1:57424/],
    ["a mail inbox on another port", { status: { ...healthyStatus(), MAILPIT_URL: undefined, INBUCKET_URL: "http://127.0.0.1:54324" } }, /mail inbox/],
    ["any other address off the stack's ports", { status: { ...healthyStatus(), STUDIO_URL: "http://127.0.0.1:54323" } }, /STUDIO_URL is not one of the isolated loopback ports/],
    ["a missing service key", { status: { ...healthyStatus(), SERVICE_ROLE_KEY: undefined } }, /^The stack's status has no usable SERVICE_ROLE_KEY\. /],
    ["an empty anon key", { status: { ...healthyStatus(), ANON_KEY: "" } }, /^The stack's status has no usable ANON_KEY\. /],
    ["a service key that is not text", { status: { ...healthyStatus(), SERVICE_ROLE_KEY: { value: SERVICE } } }, /^The stack's status has no usable SERVICE_ROLE_KEY\. /],
    ["one key reported twice", { status: { ...healthyStatus(), ANON_KEY: SERVICE } }, /^The stack reported one value as both ANON_KEY and SERVICE_ROLE_KEY\. /],
  ];
  for (const [label, options, message] of statusRefusals) {
    await test(`refuses ${label}`, async () => {
      await assert.rejects(preflight({ env: cleanEnv, exec: fakeExec(options), stack: stackDir(), repo: REPO }), refusal(message));
    });
  }
  await test("accepts the legacy INBUCKET_URL name and never takes keys from elsewhere", () => {
    const { MAILPIT_URL: inbox, ...legacy } = healthyStatus();
    assert.deepEqual(checkStatus({ ...legacy, INBUCKET_URL: inbox }), { anonKey: ANON, serviceKey: SERVICE });
    assert.deepEqual(checkStatus({ ...healthyStatus(), STUDIO_URL: "", INBUCKET_URL: inbox }), { anonKey: ANON, serviceKey: SERVICE });
    assert.throws(() => checkStatus(null), refusal(/not an object/));
  });
  await test("a refusal for missing keys lists the status names that were present, and no values", () => {
    const renamed: Record<string, unknown> = healthyStatus();
    delete renamed.ANON_KEY;
    delete renamed.SERVICE_ROLE_KEY;
    const status: Record<string, unknown> = { ...renamed, "odd name with spaces": "synthetic-odd-value" };
    let message = "";
    try {
      checkStatus(status);
    } catch (error) {
      assert.ok(error instanceof Refused);
      message = error.message;
    }
    assert.equal(
      message,
      "The stack's status has no usable ANON_KEY and SERVICE_ROLE_KEY. Status fields present (names only): "
      + "API_URL, DB_URL, GRAPHQL_URL, JWT_SECRET, MAILPIT_URL, PUBLISHABLE_KEY, REST_URL, SECRET_KEY and 1 with unreadable names",
    );
    for (const value of Object.values(status)) assert.ok(!message.includes(String(value)), "a status value reached the refusal");
    assert.ok(!message.includes("odd name"));
    // SECRET_KEY and PUBLISHABLE_KEY are present above and are still not accepted in their place.
    assert.throws(() => checkStatus({ ...renamed, ANON_KEY: ANON }), refusal(/no usable SERVICE_ROLE_KEY\. .*\bANON_KEY\b.*\bSECRET_KEY\b/));
  });

  console.log("# test server");
  const echo = await startServer({
    legacyPost: async request => Response.json({ legacy: request.url }),
    post: async request => Response.json(
      { url: request.url, forwarded: request.headers.get("x-vercel-forwarded-for"), length: (await request.text()).length },
      { status: 201, headers: { "x-echo": "post" } },
    ),
    get: async request => Response.json({ url: request.url }),
  });
  const toEcho = guardedFetch(echo.origin);
  const token = echo.url.split("/")[4];
  await test("binds 127.0.0.1 on an ephemeral port behind a 32-byte capability", () => {
    assert.match(echo.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(Buffer.from(token, "base64url").length, 32);
    assert.equal(echo.url, `${echo.origin}/__g1/${token}/api/runs`);
  });
  await test("answers 404 without the token, with a wrong token and on any other path", async () => {
    const wrong = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
    for (const path of [
      "/api/runs", "/", "/__g1/api/runs", `/__g1/${wrong}/api/runs`, `/__g1/${"A".repeat(43)}/api/runs`, `/__g1/${token}`,
      `/__g1/${token}/api/runs/extra`, `/__g1/${token}/api/runs/v2`, `/__g1/${token}/api/runs/v3/extra`,
      `/__g1/${token}/api/account`, `/__g1/${token.slice(0, 20)}/api/runs`,
    ]) {
      for (const method of ["GET", "POST", "DELETE"]) {
        const response = await toEcho(`${echo.origin}${path}`, { method });
        assert.equal(response.status, 404, `${method} ${path.replace(token, "<token>")}`);
        assert.equal(await response.text(), "Not found");
      }
    }
  });
  await test("answers 405 to other methods on the capability path, and to GET on the filing path", async () => {
    for (const method of ["PUT", "PATCH", "DELETE", "OPTIONS"]) {
      assert.equal((await toEcho(echo.url, { method })).status, 405, method);
      assert.equal((await toEcho(echo.filingUrl, { method })).status, 405, method);
    }
    assert.equal((await toEcho(echo.filingUrl)).status, 405);
  });
  await test("refuses a body over 16 KB and accepts one at the limit", async () => {
    const over = await toEcho(echo.filingUrl, { method: "POST", body: "x".repeat(BODY_LIMIT + 1) });
    assert.equal(over.status, 413);
    const huge = await toEcho(echo.filingUrl, { method: "POST", body: "x".repeat(200_000) });
    assert.equal(huge.status, 413);
    const within = await toEcho(echo.filingUrl, { method: "POST", body: "x".repeat(BODY_LIMIT) });
    assert.equal(within.status, 201);
    assert.equal((await within.json() as { length: number }).length, BODY_LIMIT);
  });
  await test("hands the handler the production path, query and headers, and returns its status, headers and body", async () => {
    const response = await toEcho(`${echo.filingUrl}?date=2026-12-13&simVersion=3`, posted({ a: 1 }));
    assert.equal(response.status, 201);
    assert.equal(response.headers.get("x-echo"), "post");
    assert.deepEqual(await response.json(), { url: `${echo.origin}/api/runs/v3?date=2026-12-13&simVersion=3`, forwarded: "2001:db8:1234:5678::5", length: 7 });
    assert.deepEqual(await (await toEcho(echo.url)).json(), { url: `${echo.origin}/api/runs` });
    assert.deepEqual(await (await toEcho(echo.url, posted({}))).json(), { legacy: `${echo.origin}/api/runs` });
  });
  await echo.close();

  console.log("# guarded fetch");
  await test("refuses another origin without sending anything", async () => {
    let sent = 0;
    const inner: typeof fetch = async () => {
      sent++;
      return new Response("ok");
    };
    const guarded = guardedFetch(API_ORIGIN, inner);
    for (const url of [
      "http://127.0.0.1:54321/rest/v1/runs", "http://localhost:57421/rest/v1/runs", "https://127.0.0.1:57421/rest/v1/runs",
      "http://127.0.0.1:57421@example.test/rest/v1/runs", "https://project.supabase.co/rest/v1/runs", "/rest/v1/runs",
    ]) await assert.rejects(guarded(url), refusal(/Blocked a request/));
    await assert.rejects(guarded(new Request("http://127.0.0.1:57420/")), refusal(/Blocked a request/));
    assert.equal(sent, 0);
    assert.equal(await (await guarded(`${API_ORIGIN}/rest/v1/runs`)).text(), "ok");
    assert.equal(sent, 1);
  });
  await test("refuses a 302 response and never follows it", async () => {
    let requests = 0;
    const redirecting = createServer((_request, response) => {
      requests++;
      response.writeHead(302, { location: "/elsewhere" });
      response.end();
    });
    await new Promise<void>(done => redirecting.listen(0, "127.0.0.1", () => done()));
    const origin = `http://127.0.0.1:${(redirecting.address() as AddressInfo).port}`;
    await assert.rejects(guardedFetch(origin)(`${origin}/start`), refusal(/Blocked a redirect \(HTTP 302\)/));
    assert.equal(requests, 1);
    await new Promise<void>(done => {
      redirecting.close(() => done());
      redirecting.closeAllConnections();
    });
  });

  console.log("# filing core seam");
  await test("the core asks each port only where the handler read it, and never opens a client when refused", async () => {
    const asked: string[] = [];
    const ports = (allowed: boolean): FilingPorts => ({
      writesAllowed: () => {
        asked.push("writesAllowed");
        return allowed;
      },
      writeDb: () => {
        asked.push("writeDb");
        throw new Error("synthetic: no client");
      },
      readDb: () => {
        asked.push("readDb");
        return undefined as unknown as SupabaseClient;
      },
    });
    /** `headers` given: sent instead of the default forwarding header, so `{}` sends none. */
    const file = (body: unknown, using: FilingPorts, headers?: Record<string, string>) => filePost(
      new Request("http://127.0.0.1/api/runs", headers === undefined ? posted(body) : {
        method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body),
      }),
      RELEASED_SERVER_REGISTRY, using,
    );
    const refusedByGuard = await file(depotFiling, ports(false));
    assert.deepEqual([refusedByGuard.status, await refusedByGuard.text(), asked.splice(0)], [403, GUARD_BODY, ["writesAllowed"]]);
    if (CLEAN_CITY_FILING_OPEN) {
      // Open: the City passes the world check and meets the write guard, then reaches the write client.
      const guardedCity = await file({ ...depotFiling, ...CITY_FILING }, ports(false));
      assert.deepEqual([guardedCity.status, await guardedCity.text(), asked.splice(0)], [403, GUARD_BODY, ["writesAllowed"]]);
      await assert.rejects(file({ ...depotFiling, ...CITY_FILING }, ports(true)), /synthetic: no client/);
      assert.deepEqual(asked.splice(0), ["writesAllowed", "writeDb"]);
    } else {
      const closedWorld = await file({ ...depotFiling, ...CITY_FILING }, ports(true));
      assert.deepEqual([closedWorld.status, await closedWorld.text(), asked.splice(0)], [403, CITY_BODY, []]);
    }
    const oldVersion = await file({ ...depotFiling, simVersion: 2 }, ports(true));
    assert.deepEqual([oldVersion.status, await oldVersion.text(), asked.splice(0)], [400, VERSION_BODY, []]);
    // A valid filing with no forwarding header reaches the write client.
    await assert.rejects(file(depotFiling, ports(true), {}), /synthetic: no client/);
    assert.deepEqual(asked.splice(0), ["writesAllowed", "writeDb"]);
    // Misleading forwarding asks the same ports in the same order.
    await assert.rejects(file(depotFiling, ports(true), { "x-forwarded-for": "203.0.113.9", "x-vercel-forwarded-for": "2001:db8:0:dec0::7" }), /synthetic: no client/);
    assert.deepEqual(asked.splice(0), ["writesAllowed", "writeDb"]);
  });

  console.log("# production route exports, real environment, real HTTP");
  const production = await loadProductionHandlers(REPO);
  await test("the released registry knows the Depot and Clean City and takes City filings only while CLEAN_CITY_FILING_OPEN", () => {
    assert.deepEqual(RELEASED_SERVER_REGISTRY.worlds.map(world => world.id), ["depot", "clean-city"]);
    assert.equal(RELEASED_SERVER_REGISTRY.acceptsFilings("depot"), true);
    assert.equal(RELEASED_SERVER_REGISTRY.acceptsFilings("clean-city"), CLEAN_CITY_FILING_OPEN);
  });
  await test("the handler and route files export only their handlers: the ports are not reachable through them", async () => {
    assert.deepEqual(Object.keys(await import("../../app/api/runs/handler")).sort(), ["handleGet", "handlePost"]);
    assert.deepEqual(Object.keys(await import("../../app/api/runs/route")).sort(), ["GET", "POST"]);
    assert.deepEqual(Object.keys(await import("../../app/api/runs/v3/route")), ["POST"]);
  });
  const real = await startServer(production);
  const toReal = guardedFetch(real.origin);
  await test("a valid Depot filing gets 403 and the exact guard message", async () => {
    const response = await toReal(real.filingUrl, posted(depotFiling));
    assert.deepEqual([response.status, await response.text()], [403, GUARD_BODY]);
  });
  await test("the retired POST /api/runs answers 400 with the reload message whatever is sent", async () => {
    for (const init of [posted(depotFiling), posted({ ...depotFiling, simVersion: 2 }), posted({ ...depotFiling, ...CITY_FILING }), { method: "POST", body: "{" }]) {
      const response = await toReal(real.url, init);
      assert.deepEqual([response.status, await response.text()], [400, VERSION_BODY]);
    }
    assert.deepEqual(real.errors, []);
  });
  await test("GET /api/runs refuses a bad date before any database", async () => {
    const response = await toReal(`${real.url}?date=bad`);
    assert.deepEqual([response.status, await response.text()], [400, '{"error":"Bad date"}']);
  });
  await test("a City filing gets the closed-world 403 (the guard's 403 while open), and an old version gets 400", async () => {
    const city = await toReal(real.filingUrl, posted({ ...depotFiling, ...CITY_FILING }));
    // Open, the City passes the world check, and outside Vercel the environment guard refuses it.
    assert.deepEqual([city.status, await city.text()], [403, CLEAN_CITY_FILING_OPEN ? GUARD_BODY : CITY_BODY]);
    const old = await toReal(real.filingUrl, posted({ ...depotFiling, simVersion: 2 }));
    assert.deepEqual([old.status, await old.text()], [400, VERSION_BODY]);
    assert.deepEqual(real.errors, []);
  });
  await real.close();

  console.log("# redaction and independent rules");
  await test("redacts given values and anything shaped like a key, hash or documentation address", () => {
    const jwt = `eyJhbGciOiJIUzI1NiJ9.${"a".repeat(30)}.${"b".repeat(20)}`;
    const sample = `key=${SERVICE} anon=${ANON} jwt=${jwt} new=sb_secret_abcDEF123 hash=${"ab12".repeat(16)} ip=2001:db8:1a2b:3c4d::5 bucket=2001:db8:1a2b:3c4d::/64 player=short-player-id profit=12.5`;
    const clean = redact(sample, [SERVICE, ANON, "short-player-id"]);
    assert.equal(clean, "key=[redacted] anon=[redacted] jwt=[redacted] new=[redacted] hash=[redacted] ip=[redacted] bucket=[redacted] player=[redacted] profit=12.5");
  });
  await test("truncation redacts a key that straddles the 160-character cut", () => {
    const key = `Zq7Lm2Xv${"0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKL"}Wp4Rt8Yn`;
    const text = `${"note ".repeat(27)} key=${key} and the rest of a long body`;
    assert.deepEqual([key.length, text.indexOf(key)], [64, 140]);
    // Why this test exists: cut first, and the 20 characters left of the key are neither the key nor shaped like one.
    assert.ok(redact(text.slice(0, 160), [key]).includes(key.slice(0, 8)));
    // Whether the key is one the harness knows or is only recognisable by its shape.
    for (const shown of [diagnostic(text, [key]), diagnostic(text, [])]) {
      for (const part of [key, key.slice(0, 8), key.slice(-8)]) assert.ok(!shown.includes(part), "part of the key reached the diagnostic");
      assert.ok(shown.length <= 160);
      assert.ok(shown.includes("key=[redacted] and the"));
    }
    assert.equal(diagnostic(text, [key], 200), redact(text, [key]));
  });
  await test("makes a synthetic manager with documentation addresses only", () => {
    for (let i = 0; i < 200; i++) {
      const identity = newIdentity(new Date());
      assert.match(identity.ip, /^2001:db8:[1-9a-f][0-9a-f]{3}:[1-9a-f][0-9a-f]{3}::5$/);
      assert.match(identity.decoy, /^2001:db8:/);
      assert.notEqual(identity.decoy, identity.ip);
      assert.match(identity.player, /^[A-Za-z0-9_-]{16,64}$/);
      assert.match(identity.nickname, /^G1 [0-9a-f]{6}$/);
      assert.deepEqual(identity.memos.map(memo => memo.tick), [0, 240]);
      assert.notDeepEqual(identity.memos[0].incentives, identity.memos[1].incentives);
    }
  });
  await test("orders timestamps by microsecond, not by text", () => {
    assert.ok(micros("2026-12-13T10:00:00.5+00:00") < micros("2026-12-13T10:00:00.500001+00:00"));
    assert.ok(micros("2026-12-13T10:00:00.12+00:00") > micros("2026-12-13T10:00:00.1199+00:00"));
    assert.equal(micros("2026-12-13T10:00:00+00:00"), Date.parse("2026-12-13T10:00:00Z") * 1000);
    assert.equal(micros("2026-12-13T11:00:00.000001+01:00"), Date.parse("2026-12-13T10:00:00Z") * 1000 + 1);
    assert.ok(sameJson({ a: 1, b: [{ c: 2, d: 3 }] }, { b: [{ d: 3, c: 2 }], a: 1 }));
    assert.ok(!sameJson({ a: 1 }, { a: 1, b: undefined }));
  });
  await test("recomputes the receipt and the three boards from rows by the SQL rules", () => {
    const row = (id: string, nickname: string, profit: number, robot_credits: number, first_attempt: boolean, at: string): StoredRow =>
      ({ id, nickname, profit, robot_credits, first_attempt, created_at: `2026-12-13T10:00:${at}+00:00` });
    const rows = [
      row("a", "Ada", 100, 5, true, "01"), row("b", "ada", 300, 6, false, "02"), row("c", "Bo", 300, 7, true, "03"),
      row("d", "Cy", 300, 8, true, "02.5"), row("e", "Di", -50, 90, true, "04"), row("f", "Ed", -70, 95, false, "05"),
      row("g", "di", -20, 99, false, "06"), row("h", "Flo", -1, 1, true, "07"), row("i", "Gus", -2, 1, true, "07"),
    ];
    assert.deepEqual(boardFor(rows, "top").map(({ id }) => id), ["b", "d", "c", "h", "i", "g", "f"]);
    assert.deepEqual(boardFor(rows, "shame").map(({ id }) => id), ["g", "f", "h"]);
    assert.deepEqual(boardFor(rows, "firstTry").map(({ id }) => id), ["d", "c", "a", "h", "i", "e"]);
    assert.deepEqual(receiptFor(rows, "Ada", 100), { rank: 3, totalRuns: 9, lowerRuns: 5, percentile: 56 });
    assert.deepEqual(receiptFor(rows, "Bo", 300), { rank: 1, totalRuns: 9, lowerRuns: 6, percentile: 67 });
    assert.deepEqual(receiptFor(rows, "Zed", -100), { rank: 8, totalRuns: 9, lowerRuns: 0, percentile: 0 });
    assert.equal(boardFor(Array.from({ length: 14 }, (_, i) => row(`r${i}`, `N${i}`, i, 0, true, "01")), "top").length, 10);
  });

  console.log("# rehearsal against an in-memory stand-in (plumbing only, not evidence of filing)");
  for (const tamper of [false, true]) {
    await test(tamper ? "the cases fail when the stored profit is not the replayed profit" : "the seven cases run in order and pass", async () => {
      const standIn = await startStandIn(today, tamper);
      const lines: string[] = [];
      try {
        const results = await runCases({
          apiOrigin: standIn.origin, keys: { anonKey: ANON, serviceKey: SERVICE }, production, now: new Date(), print: line => lines.push(line),
        });
        const summary = results.map(result => `${result.failures.length > 0 ? "FAIL" : "PASS"} ${result.name} ${result.status}`);
        const transcript = `\n${lines.join("\n")}`;
        // Open, the City filing is filed: one more gate and filing, stored in contest_runs only.
        const cityFilings = CLEAN_CITY_FILING_OPEN ? 1 : 0;
        if (!tamper) {
          assert.deepEqual(summary, [
            "PASS guard-denial 403", "PASS legacy-url-retired 400", "PASS happy-path 200", "PASS board-read 200", "PASS retry 200",
            CLEAN_CITY_FILING_OPEN ? "PASS city-filed 200" : "PASS denied-city 403", "PASS version-refused 400",
          ], transcript);
          assert.equal(standIn.runs.length, 6, "two filings on top of four seeded rows");
          assert.equal(standIn.contestRuns.length, cityFilings, "City filings in contest_runs");
          const gates = standIn.requests.filter(({ path }) => path === "rpc/run_gate_v3");
          const filings = standIn.requests.filter(({ path }) => path === "rpc/file_run_v3");
          assert.deepEqual([gates.length, filings.length], [2 + cityFilings, 2 + cityFilings], "one gate and one filing for each filing");
          for (const { body } of gates) assert.ok("p_ip_hash" in body && body.p_ip_hash === null, "run_gate_v3 was sent a p_ip_hash other than null");
          for (const { body } of filings) {
            assert.equal(body.p_ip_limit, 40, "file_run_v3 was sent a p_ip_limit other than 40");
            const filed = body.p_run as Record<string, unknown> | undefined;
            assert.ok(filed !== undefined && "ip_hash" in filed && filed.ip_hash === null, "file_run_v3 was sent a p_run.ip_hash other than null");
          }
        } else {
          assert.deepEqual(summary.filter(line => line.startsWith("FAIL")), [
            "FAIL happy-path 200", "FAIL board-read 200", "FAIL retry 200", ...(CLEAN_CITY_FILING_OPEN ? ["FAIL city-filed 200"] : []),
          ], transcript);
          assert.ok(lines.some(line => line.includes("happy-path: row profit: expected")), transcript);
        }
        for (const line of lines) for (const key of SYNTHETIC) assert.ok(!line.includes(key), "a key reached the output");
        assert.ok(lines.every(line => !/2001:db8|\/__g1\//.test(line)), "an address or capability reached the output");
      } finally {
        await standIn.close();
      }
    });
  }

  rmSync(scratch, { recursive: true, force: true });
  console.log(failed === 0 ? "SELFTEST PASS" : `SELFTEST FAIL (${failed})`);
  return failed === 0 ? 0 : 1;
}

main().then(
  code => { process.exitCode = code; },
  (error: unknown) => {
    rmSync(scratch, { recursive: true, force: true });
    console.log(`ERROR ${redact(error instanceof Error ? error.message : "unknown error", SYNTHETIC)}`);
    process.exitCode = 1;
  },
);
