import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clockLabel } from "../../lib/sim";
import { DEFAULT_INCENTIVES, LEVERS, type Incentives, type Memo } from "../../lib/sim/types";
import { Appeal, AppealView, CLOSED, appealStep, type AppealAction, type AppealState } from "./Appeal";

// The real replays, wrapped so each test can see whether and how often they ran.
const replays = vi.hoisted(() => ({ findIncidents: vi.fn(), runAppeal: vi.fn() }));
vi.mock(import("../../lib/sim/appeal"), async importOriginal => {
  const actual = await importOriginal();
  replays.findIncidents.mockImplementation(actual.findIncidents);
  replays.runAppeal.mockImplementation(actual.runAppeal);
  return { ...actual, ...replays };
});

const freeze = <T,>(value: T): T => {
  if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const policy = (inc: Partial<Incentives> = {}): Incentives => ({ ...DEFAULT_INCENTIVES, perDelivery: 0, ...inc });
// Frozen all the way down: an appeal that wrote to the snapshot would throw.
const shift = (incentives: Incentives) => freeze({ seed: 42, memos: [{ tick: 0, incentives }] as Memo[] });
const speed = shift(policy({ speedBonus: 5 })), parked = shift(policy());

/** What the handlers do: one player action after another, through the same function. */
const play = (s: typeof speed, ...actions: AppealAction[]) => actions.reduce((state, action) => appealStep(s, state, action), CLOSED);
const html = (state: AppealState) => renderToStaticMarkup(<AppealView state={state} date="2026-12-11" onAction={() => {}} />);
const count = (text: string, part: string | RegExp) => text.split(part).length - 1;
/** Every labelled input on the page, with its attributes and the text of its label. */
const inputs = (page: string) => [...page.matchAll(/<label><input ([^>]*)\/><span>(.*?)<\/span><\/label>/g)].map(([, attrs, label]) => ({
  attrs: Object.fromEntries([...attrs.matchAll(/([a-z-]+)="([^"]*)"/g)].map(m => [m[1], m[2]])), label,
}));
const directionsOf = (page: string) => inputs(page).filter(i => ["-1", "0", "1"].includes(i.attrs.value));
/** The body of each result branch, after its heading and its one-line rule. */
const branches = (page: string) => Object.fromEntries([...page.matchAll(/<section[^>]*><h5[^>]*>(Keep|Changed)<\/h5><p>[^<]*<\/p>(.*?)<\/section>/g)]
  .map(m => [m[1], m[2]])) as Record<"Keep" | "Changed", string>;
const writes = { fetch: vi.fn(), setItem: vi.fn(), sendBeacon: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", writes.fetch);
  vi.stubGlobal("localStorage", { setItem: writes.setItem, getItem: vi.fn(), removeItem: vi.fn() });
  vi.stubGlobal("sessionStorage", { setItem: writes.setItem, getItem: vi.fn(), removeItem: vi.fn() });
  vi.stubGlobal("navigator", { sendBeacon: writes.sendBeacon });
});
afterEach(() => vi.unstubAllGlobals());

describe("unranked appeal", () => {
  it("shows the Unranked label and replays nothing until the player opens it", () => {
    const closed = renderToStaticMarkup(<Appeal s={speed} date="2026-12-11" />);
    expect(closed).toMatch(/<span[^>]*>Unranked<\/span>/);
    expect(closed).toContain("Your score and leaderboard entry stay the same.");
    expect(closed).toMatch(/<button type="button"[^>]*aria-expanded="false" aria-controls="[^"]+"[^>]*>Appeal an incident \(unranked\)<\/button>/);
    expect(closed).toMatch(/<div id="[^"]+" hidden=""><\/div>/);
    for (const text of ["damaged on the construction shortcut", "<ol", "<fieldset", "role=\"status\""]) expect(closed).not.toContain(text);
    expect(replays.findIncidents).not.toHaveBeenCalled();
    expect(replays.runAppeal).not.toHaveBeenCalled();
  });

  it("lists each damaged parcel once the player opens it, replaying the shift a single time", () => {
    const opened = play(speed, { type: "toggle" }), list = html(opened);
    expect(replays.findIncidents).toHaveBeenCalledTimes(1);
    expect(replays.findIncidents).toHaveBeenCalledWith(speed.seed, speed.memos);
    expect(opened.incidents!.length).toBeGreaterThan(1);
    expect(count(list, "damaged on the construction shortcut")).toBe(opened.incidents!.length);
    const first = opened.incidents![0];
    expect(list).toContain(`<time>${clockLabel(first.tick)}</time><span>${first.robotName} · parcel #${first.parcelId} · damaged on the construction shortcut</span>`);
    expect(list).toContain("Damaged parcels on 2026-12-11");
    expect(list).toMatch(/aria-expanded="true"[^>]*>Close the appeal</);
    // Listing is not appealing: no branch replay, no rule control, until an incident is chosen.
    expect(list).not.toContain("<fieldset");
    expect(replays.runAppeal).not.toHaveBeenCalled();
    // Closing and reopening reuses the list.
    const reopened = appealStep(speed, appealStep(speed, opened, { type: "toggle" }), { type: "toggle" });
    expect(reopened.incidents).toBe(opened.incidents);
    expect(replays.findIncidents).toHaveBeenCalledTimes(1);
  });

  it("pauses the chosen incident and shows the policy in force and what happened, without advice", () => {
    const opened = play(speed, { type: "toggle" }), incident = opened.incidents![0];
    const paused = html(appealStep(speed, opened, { type: "select", id: incident.id }));
    expect(paused).toContain(`Paused at ${clockLabel(incident.pauseTick)}`);
    expect(paused).toContain(`${incident.robotName} is carrying ${incident.fragile ? "fragile " : ""}parcel #${incident.parcelId}`);
    for (const { id, label } of LEVERS) expect(paused).toContain(`<span>${label}</span><b>notch ${incident.incentives[id]} of 5</b>`);
    expect(paused).toContain(`<dt>Decision at ${clockLabel(incident.tick)}</dt><dd>Carried on to the door</dd>`);
    expect(paused).toContain(`<dd>“${incident.original.thought}”</dd>`);
    expect(paused).toContain(`<dt>Parcel #${incident.parcelId}</dt><dd>Delivered damaged</dd>`);
    expect(paused).toContain("aria-pressed=\"true\"");
    expect(paused).not.toMatch(/recommend|best lever|should|advice|suggest/i);
    expect(replays.runAppeal).not.toHaveBeenCalled();
  });

  it("offers one rule change through native controls a keyboard can reach in order", () => {
    const opened = play(speed, { type: "toggle" }), id = opened.incidents![0].id;
    const chosen = play(speed, { type: "toggle" }, { type: "select", id }, { type: "lever", lever: "damageFine" }, { type: "delta", delta: 1 });
    const page = html(chosen);
    // Native buttons and radio groups: Tab moves between groups, arrows within one, Space and Enter activate.
    expect(page).toMatch(/<fieldset[^>]*><legend>Change one rule<\/legend>/);
    expect(page).toMatch(/<fieldset><legend>Lever<\/legend>/);
    expect(page).toMatch(/<fieldset><legend>Direction<\/legend>/);
    const all = inputs(page), directions = all.slice(LEVERS.length), levers = all.slice(0, LEVERS.length);
    expect(count(page, "<input")).toBe(all.length);
    expect(all.every(i => i.attrs.type === "radio")).toBe(true);
    expect(levers.map(i => i.attrs.value)).toEqual(LEVERS.map(l => l.id));
    expect(directions.map(i => i.attrs.value)).toEqual(["-1", "0", "1"]);
    expect(new Set(levers.map(i => i.attrs.name)).size).toBe(1);
    expect(new Set(directions.map(i => i.attrs.name)).size).toBe(1);
    expect(levers[0].attrs.name).not.toBe(directions[0].attrs.name);
    expect(count(page, "<button")).toBe(count(page, "<button type=\"button\""));
    expect(page).not.toContain("tabindex");
    expect(page).not.toMatch(/role="(button|radio)"/);
    // Tab order is document order: open, incidents, lever, direction, replay, then the announced result.
    const order = ["aria-expanded=\"true\"", "aria-pressed=\"true\"", "<legend>Lever", "<legend>Direction", ">Replay from", "role=\"status\""].map(part => page.indexOf(part));
    expect(order.every(at => at > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));

    // The choices made with those controls are the checked ones, and both notches are in words.
    expect(all.filter(i => "checked" in i.attrs).map(i => i.attrs.value)).toEqual(["damageFine", "1"]);
    expect(directions[2].label).toBe("+1 notch: from 0 to 1");
    expect(levers[3].label).toBe("Damage fine <small>notch 0</small>");
    expect(page).toContain("Damage fine: current notch 0, new notch 1.");
    // The result region exists, empty, before any result, so a later result is announced.
    expect(page).toMatch(/<div[^>]*role="status" aria-live="polite"><\/div>/);
    expect(replays.runAppeal).not.toHaveBeenCalled();
  });

  it("disables a direction at a bound, says why, and never keeps an out-of-range choice", () => {
    const opened = play(speed, { type: "toggle" }), id = opened.incidents![0].id;
    const floor = play(speed, { type: "toggle" }, { type: "select", id }, { type: "lever", lever: "perDelivery" });
    const [down, keep, up] = directionsOf(html(floor));
    // The native disabled state is what assistive technology announces; the label gives the reason.
    expect(down.attrs).toHaveProperty("disabled");
    expect(down.label).toBe("−1 notch: unavailable, already at notch 0");
    expect(keep.attrs).not.toHaveProperty("disabled");
    expect(keep.attrs).toHaveProperty("checked");
    expect(up.attrs).not.toHaveProperty("disabled");
    expect(up.label).toBe("+1 notch: from 0 to 1");
    expect(appealStep(speed, floor, { type: "delta", delta: -1 })).toBe(floor);

    const ceiling = play(speed, { type: "toggle" }, { type: "select", id }, { type: "lever", lever: "speedBonus" }, { type: "delta", delta: -1 });
    const [lower, , raise] = directionsOf(html(ceiling));
    expect(raise.attrs).toHaveProperty("disabled");
    expect(raise.label).toBe("+1 notch: unavailable, already at notch 5");
    expect(lower.attrs).toHaveProperty("checked");
    expect(lower.label).toBe("−1 notch: from 5 to 4");
    expect(ceiling.delta).toBe(-1);
    // Moving to a lever where that direction is out of range falls back to no change.
    const moved = appealStep(speed, ceiling, { type: "lever", lever: "perDelivery" });
    expect(moved.delta).toBe(0);
    expect(html(moved)).toContain("Pay per delivery: current notch 0, new notch 0 (no change).");
  });

  it("says plainly when there is nothing to appeal", () => {
    const empty = play(parked, { type: "toggle" }), page = html(empty);
    expect(empty.incidents).toEqual([]);
    expect(page).toContain("<p role=\"status\">No damaged parcels this shift, so there is no incident to appeal.</p>");
    for (const text of ["<ol", "<fieldset", "Paused at"]) expect(page).not.toContain(text);
    expect(appealStep(parked, empty, { type: "run" })).toBe(empty);
    expect(replays.runAppeal).not.toHaveBeenCalled();
  });

  it("shows the same notch as no change: identical branches and a zero difference", () => {
    const opened = play(speed, { type: "toggle" }), id = opened.incidents![0].id;
    const same = play(speed, { type: "toggle" }, { type: "select", id }, { type: "run" });
    expect(replays.runAppeal).toHaveBeenCalledTimes(1);
    expect(replays.runAppeal).toHaveBeenCalledWith(speed.seed, speed.memos, id, "perDelivery", 0);
    const page = html(same);
    expect(page).toContain("<strong>No change.</strong> The notch is the same, so Keep and Changed are the same replay.");
    expect(page).toContain("Difference in company profit, Changed minus Keep: <b>$0</b>");
    expect(page).toContain("Both branches replay your shift from the start. Keep is your shift as it happened. Nothing differs in Changed.");
    expect(page).toContain("<p>Nothing changed. Pay per delivery stays at notch 0.</p>");
    expect(count(page, "Pay per delivery stays at notch 0.")).toBe(2);
    const { Keep, Changed } = branches(page);
    expect(Keep.length).toBeGreaterThan(100);
    expect(Changed).toBe(Keep);
    for (const text of ["Same decision.", "moves from notch", "The only difference"]) expect(page).not.toContain(text);
  });

  it("shows Keep as the shift as it happened, next to the one rule that differs in Changed", () => {
    const opened = play(speed, { type: "toggle" }), incident = opened.incidents![0];
    const done = play(speed, { type: "toggle" }, { type: "select", id: incident.id }, { type: "lever", lever: "lostFine" }, { type: "delta", delta: 1 }, { type: "run" });
    const result = done.result!;
    if (!("control" in result)) throw new Error(result.status);
    expect(result.status).toBe("sameDecision");
    const page = html(done);
    expect(page).toMatch(/role="status" aria-live="polite"><p><strong>Same decision\.<\/strong> The robot made the same choice with this change\.<\/p>/);
    // The real difference, not an assumed zero: the changed notch stays in force after the decision.
    const diff = Math.round(result.profitDifference);
    expect(page).toContain(`Changed minus Keep: <b>${diff > 0 ? "+" : diff < 0 ? "−" : ""}$${Math.abs(diff).toLocaleString("en-US")}</b>`);
    expect(page).toContain(`Both branches replay your shift from the start. Keep is your shift as it happened. The only difference in Changed is Lost-parcel fine at notch 1 from ${clockLabel(incident.pauseTick)} until the shift closes.`);
    expect(page).toContain("No memo is issued for it, so there is no memo fee and nothing else differs.");
    expect(page).not.toMatch(/appeal memo/i);
    expect(page).toMatch(/<h5 id="[^"]+">Keep<\/h5><p>Nothing changed\. Lost-parcel fine stays at notch 0\.<\/p>/);
    expect(page).toMatch(/<h5 id="[^"]+">Changed<\/h5><p>Lost-parcel fine moves from notch 0 to 1\.<\/p>/);
    // Keep repeats "As it happened" row for row, then adds the day's totals.
    const happened = page.match(/<h4>As it happened<\/h4><dl[^>]*>(.*?)<\/dl>/)![1];
    expect(count(happened, "<dt>")).toBe(3);
    expect(branches(page).Keep.startsWith(`<dl class="${page.match(/<dl class="([^"]*)"/)![1]}">${happened}<div><dt>Company profit</dt>`)).toBe(true);
    for (const branch of [result.control, result.change]) {
      expect(branch.thread.length).toBeGreaterThan(0);
      for (const e of branch.thread) expect(page).toContain(`<li><time>${clockLabel(e.tick)}</time><span>${e.text}</span></li>`);
      expect(page).toContain(`<dd>“${branch.thought}”</dd>`);
    }
    expect(count(page, "<dt>Company profit</dt>")).toBe(2);
    expect(count(page, "<dt>Robot credits</dt>")).toBe(2);
    // Headings descend in order under the Board's h2.
    expect([...page.matchAll(/<h(\d)/g)].map(m => +m[1])).toEqual([3, 4, 4, 4, 4, 5, 5]);
    expect(page.replace(/“[^”]*”/g, "")).not.toMatch(/recommend|best lever|should|advice|suggest/i);
    // Changing the control afterwards clears the stale result instead of leaving it on screen.
    expect(appealStep(speed, done, { type: "delta", delta: 0 }).result).toBeNull();
  });

  it("reports a different decision, and when a later memo ends the change", () => {
    const standard = shift(DEFAULT_INCENTIVES), opened = play(standard, { type: "toggle" });
    const flipped = opened.incidents!.slice(0, 6)
      .map(i => play(standard, { type: "toggle" }, { type: "select", id: i.id }, { type: "lever", lever: "damageFine" }, { type: "delta", delta: 1 }, { type: "run" }))
      .find(state => state.result?.status === "decisionChanged")!;
    expect(flipped).toBeDefined();
    const page = html(flipped), { Keep, Changed } = branches(page);
    expect(page).toContain("<strong>Different decision.</strong> The robot made a different choice with this change.");
    expect(page).toContain("The only difference in Changed is Damage fine at notch 1 from");
    expect(Keep).toContain("<dd>Carried on to the door</dd>");
    expect(Keep).toContain("<dd>Delivered damaged</dd>");
    expect(Changed).toContain("<dd>Turned to the canal</dd>");
    expect(Changed).toContain("<dd>Dumped in the canal</dd>");
    expect(Keep.startsWith(page.match(/<h4>As it happened<\/h4>(<dl[^>]*>.*?)<\/dl>/)![1])).toBe(true);

    // The player's own later memo replaces the whole policy, so the change ends there.
    const later = freeze({ seed: speed.seed, memos: [...structuredClone(speed.memos), { tick: 900, incentives: policy({ speedBonus: 5 }) }] as Memo[] });
    const id = play(later, { type: "toggle" }).incidents![0].id;
    const ended = play(later, { type: "toggle" }, { type: "select", id }, { type: "lever", lever: "lostFine" }, { type: "delta", delta: 1 }, { type: "run" });
    expect(ended.result).toMatchObject({ until: 900 });
    expect(html(ended)).toContain(`at notch 1 from ${clockLabel(Number(id.split(":")[1]) - 1)} until your next memo at ${clockLabel(900)}.`);
  });

  it("never invents a decision: if the change means the parcel was not damaged at T, it says so", () => {
    const opened = play(speed, { type: "toggle" }), id = opened.incidents![0].id;
    const done = play(speed, { type: "toggle" }, { type: "select", id }, { type: "lever", lever: "lostFine" }, { type: "delta", delta: 1 }, { type: "run" });
    const result = done.result!;
    if (!("control" in result)) throw new Error(result.status);
    const { incident } = result;
    const absent = html({ ...done, result: { ...result, status: "noDecision", change: { ...result.change, decision: "none", thought: null } } });
    expect(absent).toContain(`<strong>No decision to compare.</strong> With this change, parcel #${incident.parcelId} was not damaged at ${clockLabel(incident.tick)} in the Changed branch, so ${incident.robotName} had no choice to make there.`);
    expect(branches(absent).Changed).toContain(`<dd>None: the parcel was not damaged at ${clockLabel(incident.tick)}</dd>`);
    expect(count(absent, "None: the parcel was not damaged")).toBe(1);
    expect(branches(absent).Keep).toBe(branches(html(done)).Keep);
    expect(absent).not.toContain("Same decision.");
  });

  it("writes nothing: no network, no storage, no filing, and the snapshot is untouched", () => {
    const onSubmit = vi.fn(), before = structuredClone(speed);
    // @ts-expect-error Appeal has no onSubmit prop: it cannot file anything.
    renderToStaticMarkup(<Appeal s={speed} onSubmit={onSubmit} />);
    const opened = play(speed, { type: "toggle" }), id = opened.incidents![0].id;
    const done = play(speed, { type: "toggle" }, { type: "select", id }, { type: "lever", lever: "damageFine" }, { type: "delta", delta: 1 }, { type: "run" });
    html(done);
    expect(done.result?.status).not.toBe("outOfBounds");
    for (const spy of [onSubmit, ...Object.values(writes)]) expect(spy).not.toHaveBeenCalled();
    expect(speed).toEqual(before);

    const source = readFileSync(new URL("./Appeal.tsx", import.meta.url), "utf8");
    expect(source).not.toMatch(/onSubmit|fetch|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|indexedDB|cookie|casebook|useEffect|garage|recordCompletion|recordFiling/);
    // The Board mounts it closed, with the snapshot and date only.
    const board = readFileSync(new URL("./Board.tsx", import.meta.url), "utf8");
    expect(count(board, "<Appeal ")).toBe(1);
    expect(board).toContain("<Appeal s={s} date={date} />\n    <form onSubmit={send}");
  });
});
