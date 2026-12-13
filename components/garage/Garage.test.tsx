import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import GaragePage from "../../app/garage/page";
import {
  EMPTY, equip, FACTORY, robotKey, ROSTER,
  type Look, type RobotInfo, type Snapshot,
} from "../../lib/garage";
import * as hooks from "../../lib/garage/useGarage";
import { CHECKING, type AccountView } from "../account/sync/store";
import Fittings from "./bay/Fittings";
import { fitting, saveError, storageIssue } from "./bay/fitting";
import Sheet from "./bay/Sheet";

const route = vi.hoisted(() => new URLSearchParams());
vi.mock("next/navigation", () => ({ useSearchParams: () => route }));
vi.mock("./preview/RobotPreview", () => ({
  default: ({ robot, look }: { robot: RobotInfo; look: Look }) => (
    <div data-preview={`${robot.name}:${look.paint}:${look.pin}`} />
  ),
}));

afterEach(() => {
  route.delete("world");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const pip = ROSTER[0];
const olive = ROSTER.find(robot => robot.world === "clean-city")!;
const fresh: Snapshot = { status: "ready", progress: EMPTY };
const blue: Look = { paint: "signal", pin: "none" };
const guest: AccountView = { ...CHECKING, status: "browser" };
const render = () => renderToStaticMarkup(<GaragePage />);

describe("Garage inspection sheet", () => {
  it("gives the static shell a title, explanation and both exits without assuming a fleet", () => {
    const shell = renderToStaticMarkup(<Sheet />);
    expect(shell).toContain("Robot <em>Garage</em>");
    expect(shell).toContain("Enable JavaScript");
    expect(shell).toContain('href="/"');
    expect(shell).toContain('href="/clean-city"');
    expect(shell).toContain('<a href="/account">Account</a>');
    expect(shell).not.toContain("data-preview");
  });

  it.each(["depot", "unknown", ""])("uses the Depot for %s and server-renders without storage", world => {
    route.set("world", world);
    const html = render();
    expect(html).toContain("Back to Depot");
    expect(html).toContain('<a href="/account">Account</a>');
    expect(html).toContain('href="/garage?world=clean-city"');
    expect(html).toContain('data-preview="Pip:factory:none"');
    expect(html).toContain("Gizmo");
    expect(html).not.toContain("Olive");
    expect(html).toContain("Loading…");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Equip</);
    expect(html).toContain("Completed shifts</dt><dd>—</dd>");
  });

  it.each(["ready", "blocked"] as const)("renders the saved sweeper, service, medals and totals when writes are %s", status => {
    route.set("world", "clean-city");
    const key = robotKey(olive.world, olive.name);
    const progress = {
      ...EMPTY, shifts: 7, days: 6, filings: 3, filedDays: 2,
      looks: { [key]: blue },
      service: { [key]: { date: "2026-12-11", shifts: 4, credits: 12.5, binned: 0, handoffs: 3 } },
      pins: EMPTY.pins.map(pin => pin.id === "inspector" ? { ...pin, current: 1 } : pin),
      medals: EMPTY.medals.map((medal, i) => i === 0 ? { ...medal, earned: true, current: 1 } : medal),
    };
    const snapshot = { status, canRead: true, progress, account: guest };
    vi.spyOn(hooks, "useGarage").mockReturnValue(snapshot);
    const html = render();
    expect(html.match(/data-preview="[^"]+"/g)).toEqual(['data-preview="Olive:signal:none"']);
    expect(html).toContain("Thyme");
    expect(html).not.toContain("Gizmo");
    expect(html).toContain("Back to Clean City");
    expect(html).toContain('href="#medals">Medals ↓</a>');
    expect(html).toContain('<h2 id="medals">Medals</h2>');
    expect(html).toContain('href="/clean-city"');
    expect(html).toContain('href="/garage?world=depot"');
    expect(html).toContain("4 shifts");
    expect(html).toContain("2026-12-11");
    expect(html).toContain("12.50 credits · 0 binned · 3 handoffs");
    expect(html).toContain("Completed shifts</dt><dd>7");
    expect(html).toContain("Active UTC days</dt><dd>6");
    expect(html).toContain("Distinct filings</dt><dd>3");
    expect(html).toContain("Ranked UTC days</dt><dd>2");
    expect(html).toContain("Clean City filing is closed");
    expect(html).toContain("This browser</strong>");
    expect(html).toContain("This browser · Both worlds");
    expect(html).not.toContain("Your account");
    expect(html).toContain("1 of 7 earned");
    if (status === "blocked") {
      expect(html).toContain(storageIssue.readOnly);
      expect(html).toContain("Read-only");
      expect(html).not.toContain(storageIssue.blocked);
      expect(html).not.toContain("<fieldset disabled");
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Restore factory</);
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Equip</);
      expect(fitting(snapshot, olive, FACTORY)).toMatchObject({ changed: true, canEquip: false, canRestore: false });
      const fit = fitting(snapshot, olive, { ...blue, pin: "inspector" });
      const preview = renderToStaticMarkup(
        <Fittings progress={progress} fit={fit} saving={false} error={null} onTry={vi.fn()} onEquip={vi.fn()} onRestore={vi.fn()} />,
      );
      expect(preview).toContain(`${fit.pin.name}: ${fit.pin.requirement} (1/2)`);
      expect(preview).toMatch(/<button[^>]*disabled=""[^>]*>Equip</);
      expect(preview).toMatch(/<button type="button">Discard</);
    }
    for (const medal of progress.medals) {
      expect(html).toContain(medal.name);
      expect(html).toContain(medal.requirement);
      expect(html).toContain(`${medal.earned ? "Earned" : "Locked"}<span>${medal.current} / ${medal.goal}`);
    }
  });

  it.each(["blocked", "damaged"] as const)("keeps try-on available with %s storage, without claiming a save", status => {
    vi.spyOn(hooks, "useGarage").mockReturnValue({ status, progress: EMPTY, account: guest });
    const html = render();
    expect(html).toContain(storageIssue[status]);
    expect(html).toContain("Service record unavailable");
    expect(html).toContain("Completed shifts</dt><dd>—</dd>");
    expect(html).toContain("Record unavailable");
    expect(html).toContain("Preview only");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Restore factory</);
    expect(html).toContain('aria-label="Signal blue"');
    expect(html).not.toContain("<fieldset disabled");
    expect(fitting({ status, progress: EMPTY }, pip, blue).canEquip).toBe(false);
  });
});

describe("Fittings", () => {
  it("previews locked combinations, explains both goals and checks current unlocks before equipping", () => {
    const draft: Look = { paint: "service", pin: "inspector" };
    const fit = fitting(fresh, pip, draft);
    expect(fit.look).toEqual(draft);
    expect(fit.canEquip).toBe(false);
    expect(fit.locked.map(item => item.id)).toEqual(["service", "inspector"]);
    const html = renderToStaticMarkup(
      <Fittings progress={EMPTY} fit={fit} saving={false} error={null} onTry={vi.fn()} onEquip={vi.fn()} onRestore={vi.fn()} />,
    );
    expect(html).toContain("Trying on · Locked");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Equip</);
    for (const item of fit.locked) {
      expect(html).toContain(`${item.name}: ${item.requirement} (0/${item.goal})`);
    }
    const paints = EMPTY.paints.map(item => ({ ...item, earned: true }));
    const pins = EMPTY.pins.map(item => ({ ...item, earned: true }));
    expect(fitting({ ...fresh, progress: { ...EMPTY, paints } }, pip, draft).canEquip).toBe(false);
    expect(fitting({ ...fresh, progress: { ...EMPTY, paints, pins } }, pip, draft).canEquip).toBe(true);
  });

  it("equips, discards and restores per robot against isolated browser storage", async () => {
    const data = new Map<string, string>();
    const locks = { request: async (_key: string, run: () => unknown) => run() };
    vi.stubGlobal("window", { navigator: { locks }, localStorage: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    } });
    const start = fitting(fresh, pip, null);
    expect(start.tryOn(FACTORY)).toBeNull();
    const preview = fitting(fresh, pip, start.tryOn(blue));
    expect(preview.canEquip).toBe(true);
    expect(preview.canRestore).toBe(false);
    const saved = await equip(pip.world, pip.name, preview.look);
    expect(saved.status).toBe("saved");
    expect(saveError(saved.status)).toBeNull();
    const updated = { ...fresh, progress: saved.progress };
    expect(fitting(updated, ROSTER[1], null).look).toEqual(FACTORY);
    expect(fitting(updated, olive, null).look).toEqual(FACTORY);
    expect(fitting(updated, pip, FACTORY).changed).toBe(true);
    expect(fitting(updated, pip, null)).toMatchObject({ look: blue, canRestore: true, changed: false });
    expect((await equip(olive.world, olive.name, blue)).status).toBe("saved");
    const restored = await equip(pip.world, pip.name, FACTORY);
    expect(restored.status).toBe("saved");
    const latest = { ...fresh, progress: restored.progress };
    expect(fitting(latest, pip, null).look).toEqual(FACTORY);
    expect(fitting(latest, olive, null).look).toEqual(blue);
    expect(saveError("duplicate")).toBeNull();
    expect(saveError("invalid")).toContain("couldn’t be equipped");
    expect(saveError("blocked")).toEqual(storageIssue.blocked);
    expect(saveError("damaged")).toEqual(storageIssue.damaged);
  });
});
