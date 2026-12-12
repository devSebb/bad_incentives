import { RELEASED_SERVER_REGISTRY } from "../../../lib/worlds/server";
import { handleGet, handlePost } from "./handler";

/** POST /api/runs — submit a finished shift. The server re-simulates it; client numbers are ignored. */
export function POST(request: Request) {
  return handlePost(request, RELEASED_SERVER_REGISTRY);
}

/** GET /api/runs?date=YYYY-MM-DD — daily leaderboards and profit distribution. */
export function GET(request: Request) {
  return handleGet(request, RELEASED_SERVER_REGISTRY);
}
