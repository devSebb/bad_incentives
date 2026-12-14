import { describe, expect, it, vi } from "vitest";
import { DEPOT, contestFor, type Contest } from "../../lib/worlds/catalog";
import { filingBody, receiptMatches, submitFiling } from "./depot/filing";

const contest: Contest = { world: "fixture-a", date: "2026-12-11", scenario: "daily", simVersion: 7 };
const memos = [{ tick: 0, incentives: { speedBonus: 2 } }];
const echo = { world: "fixture-a", date: "2026-12-11", scenario: "daily", simVersion: 7 };
const receipt = { ...echo, rank: 3, profit: 120.5, percentile: 80, firstAttempt: true };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const notFound = () => new Response("<!DOCTYPE html><html>Not Found</html>", { status: 404, headers: { "Content-Type": "text/html" } });
const sender = (response: Response | Promise<Response>) => vi.fn<typeof fetch>(async () => response);
const current = () => true;

describe("filing body", () => {
  it("is flat, with exactly the contest fields, nickname, memos and player", () => {
    const body = filingBody(contest, "Crew", memos, "player-1234567890");
    expect(Object.keys(body)).toEqual(["nickname", "world", "date", "scenario", "simVersion", "memos", "player"]);
    expect(body).toEqual({ nickname: "Crew", ...echo, memos, player: "player-1234567890" });
    expect(body.memos).toBe(memos);
  });

  it("carries the Depot's frozen contest and omits an unknown player from the JSON", () => {
    const depot = contestFor(DEPOT, "2026-12-11");
    const sent = JSON.parse(JSON.stringify(filingBody(depot, "Crew", memos, undefined)));
    expect(sent).toEqual({ nickname: "Crew", world: "depot", date: "2026-12-11", scenario: DEPOT.scenario, simVersion: DEPOT.simVersion, memos });
  });
});

describe("receipt echo", () => {
  it("accepts a receipt that echoes the contest at the top level", () => {
    expect(receiptMatches(contest, receipt)).toBe(true);
    expect(receiptMatches(contest, echo)).toBe(true);
  });

  it.each(["world", "date", "scenario", "simVersion"] as const)("rejects a wrong or missing %s", (field) => {
    const wrong = field === "simVersion" ? 8 : field === "date" ? "2026-12-12" : "other";
    expect(receiptMatches(contest, { ...receipt, [field]: wrong })).toBe(false);
    expect(receiptMatches(contest, { ...receipt, [field]: undefined })).toBe(false);
    expect(receiptMatches(contest, { ...receipt, [field]: null })).toBe(false);
    const missing: Record<string, unknown> = { ...receipt };
    delete missing[field];
    expect(receiptMatches(contest, missing)).toBe(false);
  });

  it("compares strictly, so a stringified version is a mismatch", () => {
    expect(receiptMatches(contest, { ...receipt, simVersion: "7" })).toBe(false);
  });

  it("ignores a nested echo", () => {
    expect(receiptMatches(contest, { rank: 1, contest: echo })).toBe(false);
  });

  it("rejects null and non-objects", () => {
    for (const value of [null, undefined, "", "fixture-a", 7, true, [], [echo], () => echo]) expect(receiptMatches(contest, value)).toBe(false);
  });
});

describe("filing a shift", () => {
  it("posts the flat body as JSON to /api/runs/v3 and returns the echoed receipt", async () => {
    const send = sender(reply(receipt));
    expect(await submitFiling(contest, "Crew", memos, "player-1234567890", current, send)).toEqual(receipt);
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0];
    expect(url).toBe("/api/runs/v3");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(String(init?.body))).toEqual({ nickname: "Crew", ...echo, memos, player: "player-1234567890" });
  });

  it("does not report success for a 200 with a wrong contest or incomplete receipt", async () => {
    const unconfirmed = { error: "Filing could not be confirmed for this shift." };
    const { world, ...noWorld } = receipt;
    expect(world).toBe("fixture-a");
    for (const body of [echo, { ...receipt, rank: 0 }, { ...receipt, rank: 1.5 }, { ...receipt, profit: null }, { ...receipt, error: "" },
      noWorld, { ...receipt, date: "2026-12-10" }, { ...receipt, simVersion: 6 }, { rank: 1, profit: 9 }, null]) {
      expect(await submitFiling(contest, "Crew", memos, undefined, current, sender(reply(body)))).toEqual(unconfirmed);
    }
  });

  it("returns the server's error for a refused filing, or a default", async () => {
    expect(await submitFiling(contest, "Crew", memos, undefined, current, sender(reply({ error: "That shift is closed" }, 400))))
      .toEqual({ error: "That shift is closed" });
    expect(await submitFiling(contest, "Crew", memos, undefined, current, sender(reply({}, 500)))).toEqual({ error: "Could not file your shift." });
    for (const error of ["", "  ", false, 0, {}])
      expect(await submitFiling(contest, "Crew", memos, undefined, current, sender(reply({ error }, 400)))).toEqual({ error: "Could not file your shift." });
    expect(await submitFiling(contest, "Crew", memos, undefined, current, sender(reply({ ...receipt, error: "Too many submissions. Try again later." }, 429))))
      .toEqual({ error: "Too many submissions. Try again later." });
  });

  it("reports a network failure or an unreadable reply as an error", async () => {
    const offline = vi.fn<typeof fetch>(async () => { throw new TypeError("offline"); });
    expect(await submitFiling(contest, "Crew", memos, undefined, current, offline)).toEqual({ error: "Network error. Try again." });
    expect(await submitFiling(contest, "Crew", memos, undefined, current, sender(new Response("<html>", { status: 200 })))).toEqual({ error: "Network error. Try again." });
  });

  it("tells the player to reload when an old server has no v3 route, without retrying", async () => {
    const response = notFound(), send = sender(response);
    expect(await submitFiling(contest, "Crew", memos, undefined, current, send))
      .toEqual({ error: "This board can’t accept this version. Reload the game before playing again." });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBe("/api/runs/v3");
    expect(response.bodyUsed).toBe(false);
  });

  it("reports a closed shift, not the reload message, for a 404 that lands after the shift ended", async () => {
    const send = sender(notFound());
    expect(await submitFiling(contest, "Crew", memos, undefined, () => false, send)).toEqual({ error: "That shift is no longer open." });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("drops a reply that lands after the shift was restarted or exited", async () => {
    let shift = 1;
    const filedIn = shift, isCurrent = () => shift === filedIn;
    let deliver!: (response: Response) => void;
    const pending = submitFiling(contest, "Crew", memos, undefined, isCurrent, sender(new Promise<Response>((resolve) => { deliver = resolve; })));
    shift += 1;
    deliver(reply(receipt));
    const late = await pending;
    expect(late).toEqual({ error: "That shift is no longer open." });
    expect(late).not.toHaveProperty("rank");

    for (const response of [reply({ error: "That shift is closed" }, 400), reply({ rank: 1 })]) {
      expect(await submitFiling(contest, "Crew", memos, undefined, () => false, sender(response))).toEqual({ error: "That shift is no longer open." });
    }
    const failed = await submitFiling(contest, "Crew", memos, undefined, () => false, vi.fn<typeof fetch>(async () => { throw new TypeError("offline"); }));
    expect(failed.error).toBeTruthy();
    expect(failed).not.toHaveProperty("rank");
  });
});
