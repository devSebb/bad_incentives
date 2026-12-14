// Fail-closed checks for the G1 filing harness. Every input is passed in (environment object, exec function,
// paths), so g1-selftest.ts can cover each refusal with synthetic data. Nothing here opens a network connection.
// Refusals name what failed and never quote a value: environments and status output carry keys.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";

export const PROJECT = "gd-g1-isolated";
export const API_PORT = 57421;
export const DB_PORT = 57422;
export const MAIL_PORT = 57424;
export const STACK_PORTS: readonly number[] = [API_PORT, DB_PORT, MAIL_PORT];
export const API_ORIGIN = `http://127.0.0.1:${API_PORT}`;

/** The stack's whole schema: migrations one to eight. The M6 account schema is not part of this check. */
export const MIGRATIONS: readonly string[] = [
  "20261211005121_runs.sql",
  "20261211010123_seed_bigint.sql",
  "20261211010502_explicit_grants.sql",
  "20261211013906_harden_runs.sql",
  "20261211013907_lock_runs.sql",
  "20261212000000_ip_rate_limit.sql",
  "20261212040211_contest_boards.sql",
  "20261214055147_retire_legacy_writers.sql",
];
export const FORBIDDEN_MIGRATION = "20261213200355_account_history.sql";

/**
 * Never configuration for the harness. `NODE_USE_ENV_PROXY` would let a proxy carry loopback requests, and
 * `DOCKER_CONTEXT` would name another daemon. `checkEnv` also refuses `NODE_OPTIONS` and a proxy flag.
 */
export const FORBIDDEN_ENV: readonly string[] = [
  "VERCEL", "VERCEL_ENV", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ANON_KEY", "GD_ACCOUNT_URL",
  "NODE_USE_ENV_PROXY", "DOCKER_CONTEXT", "DEBUG", "PWDEBUG", "NODE_DEBUG", "NODE_DEBUG_NATIVE",
];

/** A local unix socket with an absolute path and no whitespace. */
export const DOCKER_SOCKET = /^unix:\/\/(\/\S+)$/;
/** Only the fields `checkContainers` reads, one JSON object per container. No `Config.Env` or other environment data is asked for. */
const INSPECT_FORMAT = '{"Name":{{json .Name}},"State":{"Running":{{json .State.Running}},"Status":{{json .State.Status}}},"HostConfig":{"NetworkMode":{{json .HostConfig.NetworkMode}}},"NetworkSettings":{"Ports":{{json .NetworkSettings.Ports}}}}';

/**
 * The containers that publish the stack's ports. CLI 3.6.0 runs its mail inbox as Mailpit; earlier CLIs named
 * that container after Inbucket. Either name is the mail container. The names are read from the CLI's binary.
 */
const REQUIRED: readonly { label: string; services: readonly string[]; port: number }[] = [
  { label: "database", services: ["db"], port: DB_PORT },
  { label: "API gateway", services: ["kong"], port: API_PORT },
  { label: "mail", services: ["mailpit", "inbucket"], port: MAIL_PORT },
];
const containerName = (service: string) => `supabase_${service}_${PROJECT}`;

export class Refused extends Error {}
const refuse = (message: string): never => {
  throw new Refused(message);
};

export type Env = Readonly<Record<string, string | undefined>>;
export type Exec = (file: string, args: readonly string[]) => Promise<{ code: number; stdout: string }>;
export type StackKeys = { anonKey: string; serviceKey: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** However it is quoted or split. A path with "proxy" in it also matches: refusing that is the safe side. */
const namesProxy = (option: string) => /proxy|config[-_]file/i.test(option.replace(/["'`\\\s]/g, ""));

/** Names only. A defined name is refused even when empty. `execArgv` is what Node itself was started with. */
export function checkEnv(env: Env, execArgv: readonly string[] = process.execArgv): void {
  const present = FORBIDDEN_ENV.filter(name => env[name] !== undefined);
  if (present.length > 0) refuse(`Unset ${present.join(", ")}: the harness takes no hosted or service setting from its environment`);
  // Any option is refused, not only a proxy one: a --require or --import could install a proxy without naming it.
  if (env.NODE_OPTIONS !== undefined && env.NODE_OPTIONS.trim() !== "") refuse("Unset NODE_OPTIONS: the harness runs Node without inherited options");
  if (execArgv.some(namesProxy)) refuse("Node was started with a proxy option (value withheld)");
  if (env.DOCKER_HOST !== undefined && !env.DOCKER_HOST.startsWith("unix://")) refuse("DOCKER_HOST points away from this computer");
}

/** What `docker` and `supabase` run with: nothing that could select another stack, project or daemon. */
export function childEnv(env: Env): Record<string, string> {
  const child: Record<string, string> = { DO_NOT_TRACK: "1", SUPABASE_TELEMETRY_DISABLED: "1", SUPABASE_NO_UPDATE_NOTIFIER: "1" };
  for (const name of ["PATH", "HOME", "TMPDIR", "LANG"]) {
    const value = env[name];
    if (value) child[name] = value;
  }
  if (env.DOCKER_HOST?.startsWith("unix://")) child.DOCKER_HOST = env.DOCKER_HOST;
  return child;
}

/** JSON with `//` and block comments and trailing commas, as the Supabase CLI writes `config.jsonc`. */
export function parseJsonc(text: string): unknown {
  let json = "";
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char === '"') {
      let end = i + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
      json += text.slice(i, end + 1);
      i = end + 1;
    } else if (char === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (char === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (char === "}" || char === "]") {
      json = json.replace(/,\s*$/, "") + char;
      i++;
    } else {
      json += char;
      i++;
    }
  }
  return JSON.parse(json);
}

/** The copied config must name the isolated project and its three ports. */
export function checkStackConfig(text: string): void {
  let config: unknown;
  try {
    config = parseJsonc(text);
  } catch {
    refuse("supabase/config.jsonc could not be parsed");
  }
  if (!isRecord(config)) return refuse("supabase/config.jsonc is not an object");
  const port = (section: string) => {
    const value = config[section];
    return isRecord(value) ? value.port : undefined;
  };
  if (config.project_id !== PROJECT) refuse(`supabase/config.jsonc: project_id is not ${PROJECT}`);
  if (port("api") !== API_PORT) refuse(`supabase/config.jsonc: api.port is not ${API_PORT}`);
  if (port("db") !== DB_PORT) refuse(`supabase/config.jsonc: db.port is not ${DB_PORT}`);
  const mail = ["local_smtp", "inbucket"].filter(section => config[section] !== undefined);
  if (mail.length === 0 || !mail.every(section => port(section) === MAIL_PORT)) {
    refuse(`supabase/config.jsonc: the mail inbox port is not ${MAIL_PORT}`);
  }
}

const sha256File = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

/** Exactly the eight expected files, each byte-identical to the repository's file of the same name. */
export function checkMigrations(stackMigrations: string, repoMigrations: string): void {
  if (!existsSync(stackMigrations) || !lstatSync(stackMigrations).isDirectory()) refuse("The stack has no supabase/migrations directory");
  const found = readdirSync(stackMigrations).sort();
  if (found.includes(FORBIDDEN_MIGRATION)) refuse(`The stack contains ${FORBIDDEN_MIGRATION}, which is not part of this check`);
  const extra = found.filter(name => !MIGRATIONS.includes(name));
  if (extra.length > 0) refuse(`The stack has ${extra.length} unexpected entr${extra.length === 1 ? "y" : "ies"} in supabase/migrations: ${extra.join(", ")}`);
  const missing = MIGRATIONS.filter(name => !found.includes(name));
  if (missing.length > 0) refuse(`The stack is missing ${missing.join(", ")}`);
  for (const name of MIGRATIONS) {
    const copy = join(stackMigrations, name), source = join(repoMigrations, name);
    if (!lstatSync(copy).isFile()) refuse(`The stack's ${name} is not a regular file`);
    if (!existsSync(source)) refuse(`The repository has no ${name}`);
    if (sha256File(copy) !== sha256File(source)) refuse(`The stack's ${name} differs from the repository's`);
  }
}

/** Returns the resolved stack directory. It must be a separate directory: the CLI never runs against the repo. */
export function checkStackDir(stack: string | undefined, repo: string): string {
  if (!stack || !isAbsolute(stack)) return refuse("--stack must be the absolute path of the isolated stack directory");
  if (!existsSync(stack) || !lstatSync(stack).isDirectory()) refuse("--stack is not an existing directory");
  const resolved = realpathSync(stack);
  const inside = relative(realpathSync(repo), resolved);
  if (inside === "" || !(inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside))) {
    refuse("--stack must be outside the repository");
  }
  const config = join(resolved, "supabase", "config.jsonc");
  if (!existsSync(config) || !lstatSync(config).isFile()) refuse("The stack has no supabase/config.jsonc");
  checkStackConfig(readFileSync(config, "utf8"));
  checkMigrations(join(resolved, "supabase", "migrations"), join(repo, "supabase", "migrations"));
  return resolved;
}

type Published = { hostIp: string; hostPort: number };

function published(container: Record<string, unknown>): Published[] {
  const network = container.NetworkSettings;
  const ports = isRecord(network) && isRecord(network.Ports) ? network.Ports : {};
  return Object.values(ports).flatMap(bindings => !Array.isArray(bindings) ? [] : bindings.map(binding => ({
    hostIp: isRecord(binding) ? String(binding.HostIp) : "", hostPort: isRecord(binding) ? Number(binding.HostPort) : NaN,
  })));
}

/**
 * `docker inspect` of every running container, parsed. The isolated project publishes only its three ports,
 * on loopback, each from its own container, and nothing else on this daemon publishes any of them.
 */
export function checkContainers(inspected: unknown): void {
  if (!Array.isArray(inspected)) return refuse("docker inspect did not return a list");
  const owner = new Map(REQUIRED.flatMap(({ services, port }) => services.map(service => [containerName(service), port] as const)));
  const byName = new Map<string, { running: boolean; ports: Published[] }>();
  for (const container of inspected) {
    if (!isRecord(container) || typeof container.Name !== "string") return refuse("docker inspect returned an unreadable container");
    const name = container.Name.replace(/^\//, "");
    const state = container.State, host = container.HostConfig;
    const ports = published(container);
    byName.set(name, { running: isRecord(state) && state.Running === true && state.Status === "running", ports });
    if (!name.endsWith(`_${PROJECT}`)) {
      if (ports.some(({ hostPort }) => STACK_PORTS.includes(hostPort))) {
        refuse(`Container ${name} is outside ${PROJECT} and publishes one of its ports`);
      }
      continue;
    }
    if (isRecord(host) && host.NetworkMode === "host") refuse(`Container ${name} uses the host network`);
    for (const { hostIp, hostPort } of ports) {
      if (hostIp !== "127.0.0.1") refuse(`Container ${name} publishes a port on an address other than 127.0.0.1`);
      if (owner.get(name) !== hostPort) refuse(`Container ${name} publishes a port that is not its own of ${STACK_PORTS.join(", ")}`);
    }
  }
  for (const { label, services, port } of REQUIRED) {
    const names = services.map(containerName);
    const found = names.filter(name => byName.has(name));
    if (found.length === 0) refuse(`No ${label} container of ${PROJECT} is running (expected ${names.join(" or ")})`);
    for (const name of found) {
      const container = byName.get(name);
      if (!container?.running) refuse(`Container ${name} is not running`);
      else if (!container.ports.some(({ hostPort }) => hostPort === port)) refuse(`Container ${name} does not publish 127.0.0.1:${port}`);
    }
  }
}

/** Read-only, and the first Docker command: the daemon these checks read must be on this computer. The endpoint is never quoted. */
export async function checkDockerContext(exec: Exec): Promise<void> {
  const { code, stdout } = await exec("docker", ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]);
  if (code !== 0) refuse(`docker context inspect unavailable (exit ${code})`);
  if (!DOCKER_SOCKET.test(stdout.replace(/\n$/, ""))) refuse("The Docker context does not use a local unix socket (value withheld)");
}

/** Read-only: `docker ps`, then `docker inspect` of what is running. */
export async function checkDocker(exec: Exec): Promise<void> {
  const listed = await exec("docker", ["ps", "--no-trunc", "--format", "{{.ID}}"]);
  if (listed.code !== 0) refuse(`docker ps unavailable (exit ${listed.code})`);
  const ids = listed.stdout.split("\n").filter(text => text.trim() !== "");
  if (!ids.every(id => /^[0-9a-f]{12,64}$/.test(id))) refuse("docker ps returned an unreadable container ID");
  if (ids.length === 0) refuse(`No container is running, so ${PROJECT} is not`);
  const detail = await exec("docker", ["inspect", "--type", "container", "--format", INSPECT_FORMAT, ...ids]);
  if (detail.code !== 0) refuse(`docker inspect unavailable (exit ${detail.code})`);
  const inspected: unknown[] = [];
  for (const line of detail.stdout.split("\n").filter(text => text.trim() !== "")) {
    try {
      inspected.push(JSON.parse(line));
    } catch {
      refuse("docker inspect output could not be parsed");
    }
  }
  checkContainers(inspected);
}

function loopbackUrl(value: unknown, port: number): boolean {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.hostname === "127.0.0.1" && url.port === String(port);
  } catch {
    return false;
  }
}

/**
 * `supabase status -o json`, parsed. Field names are the ones CLI 3.6.0 defines for its status variables.
 * Returns the two keys only when every address it reports is the isolated stack on loopback.
 */
export function checkStatus(status: unknown): StackKeys {
  if (!isRecord(status)) return refuse("The stack status is not an object");
  if (status.API_URL !== API_ORIGIN) refuse(`The stack's API_URL is not ${API_ORIGIN}`);
  if (!loopbackUrl(status.DB_URL, DB_PORT)) refuse(`The stack's DB_URL is not 127.0.0.1:${DB_PORT}`);
  const mail = ["MAILPIT_URL", "INBUCKET_URL"].filter(name => status[name] !== undefined);
  if (mail.length === 0 || !mail.every(name => loopbackUrl(status[name], MAIL_PORT))) {
    refuse(`The stack's mail inbox is not 127.0.0.1:${MAIL_PORT}`);
  }
  for (const [name, value] of Object.entries(status)) {
    if (name.endsWith("_URL") && value !== null && value !== "" && !STACK_PORTS.some(port => loopbackUrl(value, port))) {
      refuse(`The stack's ${name} is not one of the isolated loopback ports`);
    }
  }
  const { ANON_KEY: anonKey, SERVICE_ROLE_KEY: serviceKey } = status;
  if (typeof anonKey !== "string" || typeof serviceKey !== "string" || !anonKey || !serviceKey || anonKey === serviceKey) {
    // Names only, so the CLI's real naming is visible. No other field is accepted in their place.
    const names = Object.keys(status).sort();
    const readable = names.filter(name => /^[A-Za-z0-9_.-]{1,64}$/.test(name));
    const unreadable = names.length - readable.length;
    const missing = ["ANON_KEY", "SERVICE_ROLE_KEY"].filter(name => typeof status[name] !== "string" || !status[name]);
    return refuse(
      `${missing.length > 0 ? `The stack's status has no usable ${missing.join(" and ")}` : "The stack reported one value as both ANON_KEY and SERVICE_ROLE_KEY"}. `
      + `Status fields present (names only): ${readable.join(", ") || "none"}${unreadable > 0 ? ` and ${unreadable} with unreadable names` : ""}`,
    );
  }
  return { anonKey, serviceKey };
}

/** Output stays in memory. A failure reports the exit code only. */
export async function readStatus(exec: Exec, stack: string): Promise<StackKeys> {
  const result = await exec("supabase", ["status", "--workdir", stack, "-o", "json"]);
  if (result.code !== 0) refuse(`status unavailable (exit ${result.code})`);
  let status: unknown;
  try {
    status = JSON.parse(result.stdout);
  } catch {
    refuse("status unavailable (output was not JSON; withheld)");
  }
  return checkStatus(status);
}

/** Every check, in order. Throws `Refused` before the harness has sent a single request. */
export async function preflight(input: {
  env: Env; exec: Exec; stack: string | undefined; repo: string; execArgv?: readonly string[];
}): Promise<StackKeys> {
  checkEnv(input.env, input.execArgv ?? process.execArgv);
  const stack = checkStackDir(input.stack, input.repo);
  await checkDockerContext(input.exec);
  await checkDocker(input.exec);
  return readStatus(input.exec, stack);
}
