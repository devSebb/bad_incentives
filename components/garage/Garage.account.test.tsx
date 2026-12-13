import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY, FACTORY, robotKey, type Look, type Progress, type RobotInfo } from "../../lib/garage";
import * as browserGarage from "../../lib/garage";
import * as hooks from "../../lib/garage/useGarage";
import { accountSync, CHECKING, type AccountView } from "../account/sync/store";
import Fittings from "./bay/Fittings";
import { storageIssue } from "./bay/fitting";
import Garage from "./Garage";

// Keep state between static renders, so trying on, saving and looking again works as it does live.
const state = vi.hoisted(() => ({ cells: [] as unknown[], at: 0, cleanups: [] as (() => void)[] }));
const bay = vi.hoisted(() => ({ props: null as Parameters<typeof Fittings>[0] | null }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useState: (initial: unknown) => {
    const i = state.at++;
    if (!(i in state.cells)) state.cells[i] = initial;
    return [state.cells[i], (next: unknown) => { state.cells[i] = next; }];
  },
  useLayoutEffect: (setup: () => () => void) => { state.cleanups.push(setup()); },
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("world=depot") }));
vi.mock("./preview/RobotPreview", () => ({
  default: ({ robot, look }: { robot: RobotInfo; look: Look }) => <div data-preview={`${robot.name}:${look.paint}`} />,
}));
vi.mock("./bay/Fittings", async original => {
  const { default: Real } = await original<typeof import("./bay/Fittings")>();
  return { default: (props: Parameters<typeof Fittings>[0]) => {
    bay.props = props;
    return <Real {...props} />;
  } };
});
vi.mock("../../lib/garage", async original => ({ ...await original<typeof import("../../lib/garage")>() }));

const pip = robotKey("depot", "Pip");
const blue: Look = { paint: "signal", pin: "none" };
const GUEST: AccountView = { ...CHECKING, status: "browser", identity: 1, available: true };
const ME: AccountView = { ...GUEST, status: "account", identity: 2, email: "crew@example.com" };
const THEM: AccountView = { ...ME, identity: 3, email: "rival@example.com", change: "switched" };

const useGarage = vi.spyOn(hooks, "useGarage");
const send = vi.spyOn(accountSync, "send");
const equip = vi.spyOn(browserGarage, "equip");

function look(account: AccountView, progress: Progress = EMPTY, status: "loading" | "ready" | "blocked" = "ready") {
  useGarage.mockReturnValue({ status, progress, account });
  state.at = 0;
  return renderToStaticMarkup(<Garage />);
}
const settled = () => new Promise<void>(resolve => setTimeout(resolve));

beforeEach(() => {
  state.cells = [];
  state.cleanups = [];
  send.mockReset().mockRejectedValue(new Error("unexpected account write"));
  equip.mockReset().mockRejectedValue(new Error("unexpected browser write"));
});

describe("whose Garage is open", () => {
  it("names the account, and explains its counts in its own terms", () => {
    const html = look(ME, { ...EMPTY, shifts: 3, days: 2 });
    expect(html).toContain("Your account</strong>");
    expect(html).toContain("crew@example.com");
    expect(html).toContain("Your account · Both worlds");
    expect(html).toContain("Completed shifts</dt><dd>3");
    expect(html).toContain("A private save isn’t a filing.");
    expect(html).toContain("Save a finished shift privately to log Pip’s first day here.");
    expect(html).not.toMatch(/This browser<\/strong>|This browser · Both worlds/);
  });

  it("names the browser, and offers the account only where there can be one", () => {
    expect(look(GUEST)).toMatch(/This browser<\/strong>.*href="\/account"[^>]*>Sign in/);
    expect(look({ ...GUEST, guest: true })).toMatch(/private guest log is separate.*Link guest log/);
    const [hosted] = look({ ...CHECKING, status: "browser" }).match(/<div[^>]*data-owner="browser".*?<\/div>/)!;
    expect(hosted).toContain("This browser</strong>");
    expect(hosted).not.toMatch(/href=|<button|guest log/);
  });

  it.each([["signed-out", "You’re signed out"], ["offline", "Accounts can’t be reached"]] as const)(
    "says why the browser's Garage took over: %s", (change, text) => {
      const html = look({ ...GUEST, change });
      expect(html).toContain(text);
      expect(html.includes(">Check again</button>")).toBe(change === "offline");
    });

  it("shows no name, count or save while it checks", () => {
    const html = look(CHECKING, EMPTY, "loading");
    expect(html).toContain("Opening the records…");
    expect(html).toContain("Completed shifts</dt><dd>—");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Equip</);
    expect(html).not.toMatch(/This browser<|Your account</);
  });

  it("doesn't blame browser storage for an account that can't be read", () => {
    const html = look(ME, EMPTY, "blocked");
    expect(html).toContain("Your account’s record couldn’t be read");
    expect(html).not.toContain(storageIssue.blocked);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Equip</);
  });

  it("clears the account's records before Next hides the page", () => {
    const forget = vi.fn();
    const real = accountSync.forget;
    accountSync.forget = forget;
    look(ME);
    expect(forget).not.toHaveBeenCalled();
    state.cleanups.forEach(cleanup => cleanup());
    expect(forget).toHaveBeenCalledOnce();
    accountSync.forget = real;
  });
});

describe("equipping", () => {
  it("saves an account's look to the account only, tied to who was on screen", async () => {
    send.mockResolvedValueOnce({ ok: true, text: "Look saved to your account.", retry: false, identity: 2 });
    look(ME);
    bay.props!.onTry(blue);
    expect(look(ME)).toContain('data-preview="Pip:signal"');
    bay.props!.onEquip();
    await settled();
    expect(send.mock.calls).toEqual([[{ action: "equip", world: "depot", name: "Pip", look: blue }, 2]]);
    expect(equip).not.toHaveBeenCalled();
    const equipped = { ...EMPTY, looks: { [pip]: blue } };
    expect(look(ME, equipped)).toMatch(/role="status">Equipped</);
    send.mockResolvedValueOnce({ ok: true, text: "Look saved to your account.", retry: false, identity: 2 });
    bay.props!.onRestore();
    await settled();
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ look: FACTORY }), 2);
  });

  it("saves the browser's look to the browser only", async () => {
    equip.mockResolvedValueOnce({ status: "saved", progress: EMPTY, unlocked: [] });
    look(GUEST);
    bay.props!.onTry(blue);
    look(GUEST);
    bay.props!.onEquip();
    await settled();
    expect(equip.mock.calls).toEqual([["depot", "Pip", blue]]);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([["signing out", { ...GUEST, identity: 3 }], ["another account", THEM]])("drops a try-on after %s", (_, next) => {
    look(ME);
    bay.props!.onTry(blue);
    expect(look(ME)).toContain('data-preview="Pip:signal"');
    const html = look(next);
    expect(html).toContain('data-preview="Pip:factory"');
    expect(bay.props!.fit.changed).toBe(false);
  });

  it("keeps the reason in view when the session ends under a save, and the try-on out of the browser", async () => {
    send.mockResolvedValueOnce({ ok: false, text: "Your session has ended. Sign in again.", retry: true, identity: 3 });
    look(ME);
    bay.props!.onTry(blue);
    look(ME);
    bay.props!.onEquip();
    await settled();
    const html = look({ ...GUEST, identity: 3, change: "signed-out" });
    expect(html).toContain("Your session has ended. Sign in again.");
    expect(html).toContain('data-preview="Pip:factory"');
    expect(equip).not.toHaveBeenCalled();
    expect(look({ ...THEM, identity: 4 })).not.toContain("Your session has ended.");
  });

  it("keeps a failed look on the bay to try again", async () => {
    send.mockResolvedValueOnce({ ok: false, text: "This account hasn't earned that look yet.", retry: true, identity: 2 });
    look(ME);
    bay.props!.onTry(blue);
    look(ME);
    bay.props!.onEquip();
    await settled();
    const html = look(ME);
    expect(html).toContain("earned that look yet.");
    expect(html).toContain('data-preview="Pip:signal"');
    expect(look({ ...ME, identity: 9 })).not.toContain("earned that look yet.");
  });
});
