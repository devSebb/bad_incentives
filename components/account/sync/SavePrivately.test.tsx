import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_INCENTIVES } from "../../../lib/sim/types";
import { CLEAN_CITY, DEPOT, contestFor } from "../../../lib/worlds/catalog";
import { DEFAULT_POLICY } from "../../../lib/worlds/clean-city/types";
import { pendingShiftWrites } from "../../garage/integration/pending";
import type { ClosedShift } from "../../garage/integration/shift";
import SavePrivately from "./SavePrivately";
import type { SaveSlipProps } from "./SaveSlip";
import { accountSync, CHECKING, type AccountView, type Outcome } from "./store";
import * as hooks from "./useAccount";

// No DOM renderer here. Keep state between static renders, so pressing the button and looking again works as it does live.
const state = vi.hoisted(() => ({ cells: [] as unknown[], at: 0 }));
const slip = vi.hoisted(() => ({ props: null as SaveSlipProps | null }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useState: (initial: unknown) => {
    const i = state.at++;
    if (!(i in state.cells)) state.cells[i] = initial;
    return [state.cells[i], (next: unknown) => { state.cells[i] = typeof next === "function" ? next(state.cells[i]) : next; }];
  },
}));
vi.mock("./SaveSlip", async original => {
  const { default: SaveSlip } = await original<typeof import("./SaveSlip")>();
  return { default: (props: SaveSlipProps) => {
    slip.props = props;
    return <SaveSlip {...props} />;
  } };
});

const depot: ClosedShift = { contest: contestFor(DEPOT, "2026-12-11"), memos: [{ tick: 0, incentives: DEFAULT_INCENTIVES }] };
const city: ClosedShift = { contest: contestFor(CLEAN_CITY, "2026-12-11"), memos: [{ tick: 0, incentives: DEFAULT_POLICY }] };
const GUEST: AccountView = { ...CHECKING, status: "browser", identity: 4, available: true };
const SIGNED_IN: AccountView = { ...GUEST, status: "account", email: "crew@example.com" };
const OFF: AccountView = { ...CHECKING, status: "browser" };
const done = (outcome: Partial<Outcome> = {}): Outcome => ({ ok: true, text: "Shift saved privately.", retry: false, identity: 4, ...outcome });

const account = vi.spyOn(hooks, "useAccount");
const send = vi.spyOn(accountSync, "send");

function look(view: AccountView, shift = depot, canLeave = true) {
  account.mockReturnValue(view);
  state.at = 0;
  slip.props = null;
  return renderToStaticMarkup(<SavePrivately shift={shift} canLeave={canLeave} />);
}

const settled = () => new Promise<void>(resolve => setTimeout(resolve));
async function press() {
  slip.props!.onSave();
  await settled();
}

beforeEach(() => {
  state.cells = [];
  send.mockReset().mockRejectedValue(new Error("unexpected save"));
});
afterEach(() => { account.mockReset(); });

describe("Save privately", () => {
  it("is offered only where it can work, and sends nothing by being shown", () => {
    expect(look(CHECKING)).toBe("");
    expect(look(OFF)).toBe("");
    for (const view of [GUEST, SIGNED_IN]) expect(look(view)).toContain(">Save privately</button>");
    expect(send).not.toHaveBeenCalled();
  });

  it("says where the shift goes, and that it isn't a filing, before anything is sent", () => {
    const guest = look(GUEST), mine = look(SIGNED_IN);
    expect(guest).toContain("a private guest log on the server");
    expect(guest).toContain("expires after 30 days");
    expect(guest).toContain("Sign in instead");
    expect(look({ ...GUEST, guest: true })).toContain("Link it to an account");
    expect(mine).toContain("your account’s private log");
    expect(mine).not.toContain("guest");
    expect(mine).not.toContain("crew@example.com"); // the results page may outlive the session
    for (const html of [guest, mine]) {
      expect(html).toContain("It isn’t a ranked filing.");
      const [, hint] = html.match(/aria-describedby="([^"]+)"/)!;
      expect(html).toContain(`<p id="${hint}">Optional.`);
    }
  });

  it.each([["Depot", depot], ["Clean City", city]])("sends one %s shift's contest and memos, and nothing else", async (_, shift) => {
    send.mockResolvedValueOnce(done());
    look(GUEST, shift);
    await press();
    expect(send.mock.calls).toEqual([[{ action: "save", contest: shift.contest, memos: shift.memos }, 4]]);
    const html = look({ ...GUEST, guest: true }, shift);
    expect(html).toContain("Saved privately ✓");
    expect(html).toContain('<p role="status" data-failed="false">Shift saved privately.</p>');
    expect(html).toMatch(/href="\/account"[^>]*>Link it to an account/);
  });

  it("holds a world switch until the save and its cookie are back", async () => {
    const answer = Promise.withResolvers<Outcome>();
    send.mockReturnValueOnce(answer.promise);
    look(GUEST);
    expect(pendingShiftWrites()).toBeNull();
    await press();
    expect(look(GUEST)).toMatch(/aria-disabled="true">Saving…</);
    expect(look(CHECKING)).toContain("Saving…"); // it doesn't vanish under the keyboard meanwhile
    const waiting = pendingShiftWrites();
    expect(waiting).not.toBeNull();
    answer.resolve(done());
    await waiting;
    expect(pendingShiftWrites()).toBeNull();
  });

  it("keeps a failure in view, with a retry, even after the account falls away", async () => {
    send.mockResolvedValueOnce(done({ ok: false, text: "Your session has ended. Sign in again.", retry: true, identity: 5 }));
    look(SIGNED_IN);
    await press();
    const html = look({ ...OFF, identity: 5 });
    expect(html).toContain('data-failed="true">Your session has ended. Sign in again.</p>');
    expect(html).toMatch(/aria-disabled="false">Try again</);
    expect(html).not.toContain("Saved privately");
    send.mockResolvedValueOnce(done({ identity: 5 }));
    await press();
    expect(send).toHaveBeenLastCalledWith(expect.anything(), 5);
    expect(look({ ...GUEST, identity: 5 })).toContain("Saved privately ✓");
  });

  it("offers no retry for a shift that can't be saved", async () => {
    send.mockResolvedValueOnce(done({ ok: false, text: "That shift is closed", retry: false }));
    look(GUEST);
    await press();
    expect(look(GUEST)).toMatch(/aria-disabled="true">Can’t be saved</);
  });

  it("forgets what it told one player when another is looking, and one shift's result on the next", async () => {
    send.mockResolvedValue(done());
    look(SIGNED_IN);
    await press();
    expect(look(SIGNED_IN)).toContain("Saved privately ✓");
    expect(look({ ...SIGNED_IN, identity: 5 })).toContain(">Save privately</button>");
    expect(look({ ...GUEST, identity: 5 })).not.toContain("Shift saved privately.");
    expect(look(SIGNED_IN, city)).toContain(">Save privately</button>");
  });

  it("lets the next player save while the last one's request is still out, and keeps the two apart", async () => {
    const late = Promise.withResolvers<Outcome>(), theirs = { ...SIGNED_IN, identity: 5 };
    send.mockReturnValueOnce(late.promise);
    look(SIGNED_IN);
    await press();
    expect(look(SIGNED_IN)).toContain("Saving…");
    expect(look({ ...CHECKING, identity: 4 })).toContain("Saving…");
    expect(look(theirs)).toMatch(/aria-disabled="false">Save privately</);

    const second = Promise.withResolvers<Outcome>();
    send.mockReturnValueOnce(second.promise);
    await press();
    expect(send).toHaveBeenLastCalledWith(expect.anything(), 5);
    late.resolve(done()); // the first player's receipt, while the second is still waiting
    await settled();
    expect(look(theirs)).toContain("Saving…");
    expect(look(theirs)).not.toContain("Shift saved privately.");
    second.resolve(done({ identity: 5, text: "Saved for the second player." }));
    await settled();
    expect(look(theirs)).toContain("Saved for the second player.");
  });

  it("never shows a late receipt to the next player", async () => {
    const late = Promise.withResolvers<Outcome>();
    send.mockReturnValueOnce(late.promise);
    look(SIGNED_IN);
    await press();
    late.resolve(done());
    await settled();
    const html = look({ ...SIGNED_IN, identity: 5 });
    expect(html).toContain(">Save privately</button>");
    expect(html).not.toContain("Shift saved privately.");
  });

  it("drops a late answer for a shift that has been replaced", async () => {
    const late = Promise.withResolvers<Outcome>();
    send.mockReturnValueOnce(late.promise).mockResolvedValueOnce(done({ text: "This shift is already in your private log." }));
    look(GUEST);
    await press();
    look(GUEST, city);
    await press();
    late.resolve(done({ ok: false, text: "Too late", retry: true }));
    await settled();
    expect(look(GUEST, city)).toContain("already in your private log");
  });

  it("keeps the player on the page while a filing is still being recorded", () => {
    expect(look(GUEST, depot, false)).not.toContain("href=");
    expect(look(GUEST, depot, false)).toContain(">Save privately</button>");
  });
});
