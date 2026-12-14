import { RELEASED_SERVER_REGISTRY } from "../../../lib/worlds/server";
import { handleGet } from "./handler";

/**
 * POST /api/runs — retired. Every request is refused with the reload message, unread.
 *
 * The server on old `main` ignores `simVersion` on this path, so after a rollback it would replay a
 * Depot v3 shift under the older rules and file the wrong score. The v3 client therefore files only at
 * /api/runs/v3, which a rolled-back server does not have, and nothing may be scored here again:
 * a page from an older build that still posts to this path is told to reload instead.
 */
export function POST() {
  return Response.json(
    { error: "This shift was played on an older version of the game. Reload the page and play again." },
    { status: 400 },
  );
}

/** GET /api/runs?date=YYYY-MM-DD — daily leaderboards and profit distribution. */
export function GET(request: Request) {
  return handleGet(request, RELEASED_SERVER_REGISTRY);
}
