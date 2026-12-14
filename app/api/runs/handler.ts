import { dbRead, dbWrite } from "../../../lib/db";
import type { ServerRegistry } from "../../../lib/worlds/server";
import { writesEnabled } from "../../../lib/writeGuard";
import { filePost, readBoard, type FilingPorts } from "./filing-core";

const PRODUCTION_PORTS: FilingPorts = Object.freeze({
  writesAllowed: () => writesEnabled(process.env),
  writeDb: () => dbWrite(),
  readDb: () => dbRead(),
  rateLimitSecret: () => process.env.RATE_LIMIT_SECRET,
});

/** POST /api/runs — submit a finished shift. The server re-simulates it; client numbers are ignored. */
export async function handlePost(request: Request, registry: ServerRegistry) {
  return filePost(request, registry, PRODUCTION_PORTS);
}

/** GET /api/runs?world=&date=YYYY-MM-DD&scenario=&simVersion= — one contest's leaderboards and profit distribution. */
export async function handleGet(request: Request, registry: ServerRegistry) {
  return readBoard(request, registry, PRODUCTION_PORTS);
}
