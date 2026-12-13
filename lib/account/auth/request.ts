import { z } from "zod";
import { AccountError, type AccountAction } from "../types";
import type { AccountConfig } from "./config";

// 80 memos with six levers come to about 11 KB.
const MAX_BODY_BYTES = 32 * 1024;
const MAX_MEMOS = 80;
// bcrypt, which Auth uses, reads no further than 72 bytes.
const MAX_PASSWORD_BYTES = 72;

const passwordOf = (minimum: number) =>
  z.string().min(minimum).refine(value => Buffer.byteLength(value) <= MAX_PASSWORD_BYTES);
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const code = z.string().trim().regex(/^\d{6}$/);
const newPassword = passwordOf(10), currentPassword = passwordOf(1);
const confirm = z.literal(true);

// Strict, so a field is refused outside its own action. Only `exchange` may carry `player`.
const actionSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("signup"), email }),
  z.strictObject({ action: z.literal("signin"), email, password: currentPassword }),
  z.strictObject({ action: z.literal("verify"), email, code, password: newPassword }),
  z.strictObject({ action: z.literal("forgot"), email }),
  z.strictObject({ action: z.literal("reset"), email, code, password: newPassword }),
  z.strictObject({ action: z.literal("signout") }),
  z.strictObject({ action: z.literal("delete"), password: currentPassword, confirm }),
  z.strictObject({
    action: z.literal("save"),
    contest: z.strictObject({
      world: z.string().max(40), date: z.string().max(10), scenario: z.string().max(40), simVersion: z.number().int(),
    }),
    // Only bounded here. The world's adapter checks each memo before any replay.
    memos: z.array(z.unknown()).min(1).max(MAX_MEMOS),
  }),
  z.strictObject({ action: z.literal("exchange"), player: z.uuid() }),
  z.strictObject({ action: z.literal("claim"), confirm }),
  z.strictObject({
    action: z.literal("equip"), world: z.enum(["depot", "clean-city"]), name: z.string().min(1).max(40),
    look: z.strictObject({
      paint: z.enum(["factory", "signal", "founders", "night", "service"]), pin: z.enum(["none", "inspector", "laurel"]),
    }),
  }),
  z.strictObject({ action: z.literal("history"), offset: z.number().int().min(0).max(100_000).multipleOf(20) }),
]);

/** Our own words only: a schema library's message can quote what was sent. */
function fieldError(field: unknown, action: unknown): string {
  switch (field) {
    case "email": return "Enter a valid email address.";
    case "code": return "Enter the six-digit code from the email.";
    case "confirm": return "Confirm this step to continue.";
    case "password":
      return action === "verify" || action === "reset" ? "Use a password of 10 to 72 characters." : "Enter your password.";
    default: return "That account request is not valid.";
  }
}

/**
 * SameSite treats every localhost port as one site, so the cookies alone don't stop another local page.
 * The exact Origin and a header that needs a CORS preflight do.
 */
function checkSameOrigin(headers: Headers, { origin }: AccountConfig) {
  const site = headers.get("sec-fetch-site");
  if (headers.get("origin") !== origin || headers.get("x-gd-account") !== "1" || (site !== null && site !== "same-origin")) {
    throw new AccountError("This page can't make account requests.", 403);
  }
}

async function readBody(request: Request): Promise<string> {
  const tooLarge = () => new AccountError("That account request is too large.", 413);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) throw tooLarge();
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  // Counted as it arrives: Content-Length can be missing or wrong.
  for (let size = 0, part = await reader?.read(); reader && part && !part.done; part = await reader.read()) {
    size += part.value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(part.value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function readAction(request: Request, config: AccountConfig): Promise<AccountAction> {
  checkSameOrigin(request.headers, config);
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    throw new AccountError("Account requests must be JSON.", 415);
  }
  const text = await readBody(request);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new AccountError("That account request is not valid.", 400);
  }
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    throw new AccountError(fieldError(parsed.error.issues[0]?.path[0], (body as { action?: unknown } | null)?.action), 400);
  }
  // The memos are still unknown to this layer. See the schema.
  return parsed.data as AccountAction;
}
