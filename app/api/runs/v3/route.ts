import { RELEASED_SERVER_REGISTRY } from "../../../../lib/worlds/server";
import { handlePost } from "../handler";

/** application/json, optionally with charset=utf-8. Compared case-insensitively; no other media type or parameter passes. */
const JSON_MEDIA_TYPE = /^application\/json(?:\s*;\s*charset=(?:utf-8|"utf-8"))?\s*$/i;

/**
 * POST /api/runs/v3 — file a finished shift. The server re-simulates it; client numbers are ignored.
 * The path is versioned so a server without the v3 rules has no route here and cannot score the shift.
 * The media type is checked from the headers alone, so a refused request's body is never read.
 */
export function POST(request: Request) {
  if (!JSON_MEDIA_TYPE.test(request.headers.get("content-type") ?? "")) {
    return Response.json({ error: "Send the shift as application/json." }, { status: 415 });
  }
  return handlePost(request, RELEASED_SERVER_REGISTRY);
}
