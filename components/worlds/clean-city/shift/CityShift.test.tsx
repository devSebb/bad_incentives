import { readFileSync } from "node:fs";
import { createRef, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLEAN_CITY, contestFor } from "../../../../lib/worlds/catalog";
import { FLEET_NAMES, type FleetBot, type FleetFrame } from "../../../../lib/worlds/clean-city/fleet";
import { citySeed, cityConditions, compareOptions, replayCity } from "../../../../lib/worlds/clean-city/sim";
import {
  CASES, DEFAULT_POLICY, FLEET_SIZE, LEVERS, MAX_NOTCH, SHIFT_TICKS, type CityPolicy, type CityState,
} from "../../../../lib/worlds/clean-city/types";
import { SOURCES } from "../../../../lib/worlds/clean-city/v3/litter";
import { formatInteger } from "../CityBoard";
import CityStandings from "../CityStandings";
import { CityFiling } from "./CityFiling";
import CityShift, { ShiftView, type ShiftViewProps } from "./CityShift";
import { createShiftController, type CasebookSave, type ShiftController, type ShiftEnv } from "./controller";
import { clockText, crewStatus, forecastCells, formatMoney, leverEffect, openingOptions, outcomeLine, signedCredits, sinceMemo } from "./parts";

type MapProps = { frame: FleetFrame; playing: boolean; speed: number; className?: string };
const mapMock = vi.hoisted(() => vi.fn<(props: MapProps) => null>(() => null));
const boardMock = vi.hoisted(() => vi.fn<(props: { date?: string; compact?: boolean }) => null>(() => null));

const gate = vi.hoisted(() => ({ open: false }));

vi.mock("../street/CityMap", () => ({ default: mapMock }));
vi.mock("../CityBoard", async importOriginal => {
  const actual = await importOriginal<typeof import("../CityBoard")>();
  return { ...actual, default: boardMock };
});
vi.mock("../../../../lib/worlds/catalog", async importOriginal => ({
  ...await importOriginal<typeof import("../../../../lib/worlds/catalog")>(),
  get CLEAN_CITY_FILING_OPEN() { return gate.open; },
}));

const DATE = "2026-12-11";
const DEPOT_TERMS = ["Depot", "parcel", "Profit", "Reward credits", "canal", "Hall of Shame", "Fig.", "Appeal"];
/** The plaza, and the two-sweeper rules that went with it. */
const V2_TERMS = ["piazza", "plaza", "both sweepers", "two sweepers", "rules v2"];

type Props = Record<string, unknown> & { children?: ReactNode };
type Host = ReactElement<Props> & { type: string };

/** Host elements of the hook-free shift controls. React renders the filing and the standings separately in html(). */
function hosts(node: ReactNode, filings: ReactElement<Props>[] = []): Host[] {
  const found: Host[] = [];
  const visit = (value: ReactNode): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!isValidElement<Props>(value)) return;
    if (value.type === CityFiling) return void filings.push(value);
    if (value.type === CityStandings) return;
    if (typeof value.type === "function") return visit((value.type as (props: Props) => ReactNode)(value.props));
    if (typeof value.type === "string") found.push(value as Host);
    visit(value.props.children);
  };
  visit(node);
  return found;
}

/** The filing elements the shift renders, as given and not rendered. */
function filings(view: ReactNode) {
  const found: ReactElement<Props>[] = [];
  hosts(view, found);
  return found;
}

/** The standings elements the shift renders, as given and not rendered. */
function standings(view: ReactNode): ReactElement<Props>[] {
  const found: ReactElement<Props>[] = [];
  const visit = (value: ReactNode): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!isValidElement<Props>(value)) return;
    if (value.type === CityStandings) return void found.push(value);
    if (value.type === CityFiling) return;
    if (typeof value.type === "function") return visit((value.type as (props: Props) => ReactNode)(value.props));
    visit(value.props.children);
  };
  visit(view);
  return found;
}

const BOARD_CLOSED = "Clean City’s public board is closed";
const saysBoardClosed = (view: ReactNode) => hosts(view).some(element => text(element.props.children).includes(BOARD_CLOSED));

function text(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join("");
  return isValidElement<Props>(node) ? text(node.props.children) : "";
}

const nameOf = (element: Host) => typeof element.props["aria-label"] === "string" ? element.props["aria-label"] as string : text(element.props.children).trim();
const buttons = (view: ReactNode) => hosts(view).filter(element => element.type === "button");
function button(view: ReactNode, name: string): Host {
  const match = buttons(view).find(element => nameOf(element) === name);
  if (!match) throw new Error(`No button "${name}". Found: ${buttons(view).map(nameOf).join(", ")}`);
  return match;
}
const click = (view: ReactNode, name: string) => (button(view, name).props.onClick as () => void)();
/** Markup without tags, as a reader gets it. */
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

function fakeEnv(storage: ShiftEnv["storage"] = vi.fn(() => null)) {
  const frames = new Map<number, (now: number) => void>();
  let next = 1;
  const env: ShiftEnv = {
    requestFrame: callback => { frames.set(next, callback); return next++; },
    cancelFrame: id => { frames.delete(id); },
    hidden: () => false,
    subscribeVisibility: () => () => undefined,
    storage,
  };
  const runFrame = (now: number) => {
    for (const [id, callback] of [...frames]) if (frames.delete(id)) callback(now);
  };
  return { env, runFrame };
}

function setup(date = DATE) {
  const { env, runFrame } = fakeEnv();
  const controller = createShiftController({ seed: citySeed(date), date, env });
  controller.attach();
  const onExit = vi.fn(), onRestart = vi.fn();
  const props = (overrides: Partial<ShiftViewProps> = {}): ShiftViewProps => ({
    contest: contestFor(CLEAN_CITY, date),
    state: controller.session.state,
    snapshot: controller.getSnapshot(),
    memos: controller.session.memos,
    casebook: { book: {}, unreadable: false },
    onOpen: controller.open,
    onTogglePause: controller.togglePause,
    onSpeed: controller.setSpeed,
    onLever: controller.setLever,
    onExit,
    onRestart,
    ...overrides,
  });
  const view = (overrides?: Partial<ShiftViewProps>) => <ShiftView {...props(overrides)} />;
  const html = (overrides?: Partial<ShiftViewProps>) => renderToStaticMarkup(view(overrides));
  let now = 0;
  /** At the opening 2×, a 125 ms frame is one tick. */
  const run = (ticks: number) => {
    runFrame(now);
    for (let n = 0; n < ticks; n++) runFrame(now += 125);
  };
  return { controller, env, runFrame, run, onExit, onRestart, props, view, html };
}

function finish(controller: ShiftController, run: (ticks: number) => void) {
  controller.open();
  run(SHIFT_TICKS + 1);
  expect(controller.getSnapshot().phase).toBe("ended");
}

const mapProps = () => mapMock.mock.calls.at(-1)![0];

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  mapMock.mockClear();
  boardMock.mockClear();
  fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  gate.open = false;
  vi.unstubAllGlobals();
});

describe("the opening screen", () => {
  it("shows the city, one Open shift action, all four levers, the day's forecast and the whole crew", () => {
    const html = renderToStaticMarkup(<CityShift date={DATE} onExit={vi.fn()} onRestart={vi.fn()} />);
    const conditions = cityConditions(citySeed(DATE));

    expect(mapProps()).toMatchObject({ playing: false, speed: 2 });
    expect(mapProps().frame.robots).toHaveLength(FLEET_SIZE);
    expect(html.match(/>Open shift</g)).toHaveLength(1);
    expect(html).not.toMatch(/>(Pause|Resume)</);
    expect(html).toContain("Not open yet");
    expect(html).toContain(">09:00<");
    expect(html).toContain("Memos 0 of 80");
    expect(html).toContain("Changes in the same minute share one memo.");
    for (const lever of LEVERS) {
      for (let notch = 0; notch <= MAX_NOTCH; notch++) expect(html).toContain(`aria-label="${lever.label}: ${notch}"`);
      expect(html).toContain(lever.description.replace(/'/g, "&#x27;"));
    }
    expect(html).toContain(conditions.name);
    for (const [label, value] of forecastCells(conditions)) expect(html).toContain(`<dt>${label}</dt><dd>${value}</dd>`);
    expect(html).toContain("<details");
    expect(html).toContain(conditions.facts[1]);
    for (const name of FLEET_NAMES.slice(0, FLEET_SIZE)) expect(html).toContain(`data-sweeper="${name}"`);
    expect(html).not.toMatch(/\sdisabled[\s=>]/);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(boardMock).not.toHaveBeenCalled();
  });

  it("reads clock, pay and reasons before the notes", () => {
    const html = renderToStaticMarkup(<CityShift date={DATE} onExit={vi.fn()} onRestart={vi.fn()} />);
    const at = (needle: string) => {
      const index = html.indexOf(needle);
      expect(index, needle).toBeGreaterThan(-1);
      return index;
    };
    expect(at(">Open shift<")).toBeLessThan(at(`aria-label="${LEVERS[0].label}: 0"`));
    expect(at(`aria-label="${LEVERS[3].label}: 5"`)).toBeLessThan(at("Olive’s 09:00 choice"));
    expect(at("Olive’s 09:00 choice")).toBeLessThan(at(">Evidence<"));
    expect(at(">Evidence<")).toBeLessThan(at(">Case files<"));
  });

  it.each(["2026-12-11", "2026-12-12"])("shows citywide crowds and the %s rush outside the full forecast", date => {
    const { html, controller, run } = setup(date);
    const { pressure, rush, facts } = cityConditions(citySeed(date));
    const place = SOURCES.find(source => source.id === rush.source)!;
    const summary = `Rush: ${place.name} · ${clockText(rush.from)}–${clockText(rush.to)}`;
    const opening = html();
    const forecast = opening.match(/aria-labelledby="city-forecast-title">(.*?)<\/section>/)?.[1] ?? "";
    expect(forecast).toContain(`<dt>Crowds</dt><dd>${pressure.toFixed(1)}×</dd>`);
    expect(forecast).not.toContain("Cafés");
    expect(words(forecast)).toContain(summary);
    expect(opening).toContain(facts[3]);
    controller.open();
    run(1);
    const live = html();
    expect(live).not.toContain(summary);
    expect(live).toContain(facts[3]);
  });

  it("keeps edits pending until Open shift is clicked", () => {
    const { controller, view } = setup();
    click(view(), "Clearance pay: 4");
    expect(button(view(), "Clearance pay: 4").props["aria-pressed"]).toBe(true);
    expect(controller.session.memos).toEqual([]);
    click(view(), "Open shift");
    expect(controller.getSnapshot().phase).toBe("running");
    expect(controller.session.memos[0]).toMatchObject({ tick: 0, incentives: { clearance: 4 } });
  });
});

describe("why: Olive's opening choice", () => {
  const zeroPay = { clearance: 0, disposal: 0, handoffFine: 0, energyFine: 0 };
  const policies: CityPolicy[] = [
    DEFAULT_POLICY,
    zeroPay,
    { clearance: 1, disposal: 5, handoffFine: 5, energyFine: 0 },
    { clearance: 0, disposal: 0, handoffFine: 0, energyFine: 5 },
  ];

  it("keeps the engine's own values and choice in the opening model", () => {
    const conditions = cityConditions(citySeed(DATE));
    for (const policy of policies) {
      const engine = compareOptions(policy, conditions), shown = openingOptions(policy, conditions);
      expect(new Set(shown.map(option => option.label)).size).toBe(shown.length);
      expect(new Set(shown.map(option => option.label))).toEqual(new Set(engine.map(option => option.label)));
      expect(shown.filter(option => option.chosen)).toEqual(engine.filter(option => option.chosen));
      for (const option of shown) expect(engine).toContainEqual(option);
    }
  });

  it("follows the pending levers, in credits per minute", () => {
    const { controller, html } = setup();
    const conditions = controller.session.state.conditions;
    for (const policy of policies) {
      for (const lever of LEVERS) controller.setLever(lever.id, policy[lever.id]);
      const markup = html(), options = openingOptions(policy, conditions);
      const rates = options.filter(option => option.label !== "recharge");
      const largest = Math.max(...rates.map(option => Math.abs(option.value)), Number.EPSILON);
      for (const option of rates) {
        const row = markup.match(new RegExp(`<li data-option="${option.label}"[^>]*>(.*?)</li>`))?.[1];
        expect(row).toContain(`<b>${signedCredits(option.value)}</b>`);
        expect(row).toContain(`--share:${(Math.abs(option.value) / largest).toFixed(3)}`);
      }
      const recharge = markup.match(/<li data-option="recharge">(.*?)<\/li>/)![1];
      expect(words(recharge).trim()).toBe("Go and recharge Battery full");
      expect(recharge).not.toMatch(/<i\b|<b\b|--share/);
      expect(markup.match(/<li data-option="[^"]+" data-chosen="true"/g)).toEqual([`<li data-option="${options.find(option => option.chosen)!.label}" data-chosen="true"`]);
      expect(markup).toContain("Olive will ");
      expect(markup).toContain("Credits per minute");
    }
  });

  it("matches the live zero-pay opening: Olive waits at full charge without a recharge penalty", () => {
    const { controller, run, html } = setup();
    for (const lever of LEVERS) controller.setLever(lever.id, zeroPay[lever.id]);
    expect(html()).toContain("Olive will stand still.");
    controller.open();
    run(1);
    expect(controller.session.state.tick).toBe(1);
    expect(controller.session.state.sweepers[0]).toMatchObject({ name: "Olive", action: "wait", battery: 100, credits: 0 });
    expect(html()).toContain("At this pay, Olive would stand still.");
    expect(html()).toContain("Battery full");
  });

  it("keeps pricing the same choice at the pay in force once the shift is open", () => {
    const { controller, run, html } = setup();
    controller.open();
    run(5);
    expect(html()).toContain("At this pay, Olive would ");
    expect(html()).not.toContain("Olive will ");
  });

  it("asks the engine once for each day and pay rule, not on every tick", () => {
    const conditions = cityConditions(citySeed("2026-12-09"));
    expect(openingOptions(DEFAULT_POLICY, conditions)).toBe(openingOptions({ ...DEFAULT_POLICY }, conditions));
  });
});

describe("playing", () => {
  it("gives the map the live frame, and runs it only while the clock runs", () => {
    const { controller, run, view, html } = setup();
    html();
    expect(mapProps()).toMatchObject({ playing: false, speed: 2 });
    const opening = mapProps().frame, before = JSON.stringify(opening);
    expect(opening).toBe(controller.session.state.street);

    click(view(), "Open shift");
    run(30);
    html();
    expect(mapProps()).toMatchObject({ playing: true, speed: 2 });
    expect(mapProps().frame).toBe(controller.session.state.street);
    expect(mapProps().frame).not.toBe(opening);
    expect(mapProps().frame.time).toBeCloseTo(30 / 4);
    expect(JSON.stringify(opening)).toBe(before); // the map can still ease from the old frame

    click(view(), "Pause");
    click(view(), "3× speed");
    html();
    expect(mapProps()).toMatchObject({ playing: false, speed: 3 });
  });

  it("keeps one action slot: Open shift becomes Pause and Resume in the same place", () => {
    const { controller, view } = setup();
    const slot = (name: string) => buttons(view()).findIndex(element => nameOf(element) === name);
    const opening = slot("Open shift");
    expect(opening).toBeGreaterThan(-1);

    click(view(), "Open shift");
    expect(slot("Pause")).toBe(opening);
    expect(slot("Open shift")).toBe(-1);

    click(view(), "Pause");
    expect(controller.getSnapshot().phase).toBe("paused");
    expect(slot("Resume")).toBe(opening);
    expect(renderToStaticMarkup(view())).toContain(">Paused<");

    click(view(), "Resume");
    expect(controller.getSnapshot().phase).toBe("running");
    expect(buttons(view()).map(nameOf)).toEqual(expect.arrayContaining(["Exit", "Restart", "1× speed", "2× speed", "3× speed"]));
  });

  it("changes speed and levers through their buttons", () => {
    const { controller, view } = setup();
    click(view(), "Open shift");
    click(view(), "3× speed");
    expect(button(view(), "3× speed").props["aria-pressed"]).toBe(true);
    expect(button(view(), "2× speed").props["aria-pressed"]).toBe(false);
    click(view(), "Handoff fine: 3");
    expect(controller.session.state.policy.handoffFine).toBe(3);
    expect(button(view(), "Handoff fine: 3").props["aria-pressed"]).toBe(true);
  });

  it("gives each lever one Tab stop, and spends no memo on the notch already in force", () => {
    const { controller, run, view } = setup();
    for (const lever of LEVERS) {
      const stops = buttons(view()).filter(element => nameOf(element).startsWith(`${lever.label}: `) && element.props.tabIndex === 0);
      expect(stops.map(nameOf)).toEqual([`${lever.label}: ${DEFAULT_POLICY[lever.id]}`]);
    }
    click(view(), "Open shift");
    run(10);
    click(view(), `Clearance pay: ${DEFAULT_POLICY.clearance}`);
    expect(controller.session.memos).toHaveLength(1);
    click(view(), "Clearance pay: 5");
    expect(controller.session.memos).toHaveLength(2);
  });

  it("says what a memo changed and what the crew has done since", () => {
    const { controller, run, view, html } = setup();
    click(view(), "Open shift");
    run(60);
    const { handoffs, disposed } = controller.session.state.stats;
    click(view(), "Disposal bonus: 5");
    click(view(), "Handoff fine: 5");
    expect(words(html())).toMatch(/10:00 Disposal bonus 0 → 5, Handoff fine 0 → 5\. Since then: 0 handoffs, 0 binned\./);
    expect(html()).toContain("Memos 2 of 80");

    run(200);
    const { state } = controller.session, since = sinceMemo(state, 60);
    expect(since).toEqual({ handoffs: state.stats.handoffs - handoffs, binned: state.stats.disposed - disposed });
    expect(since.handoffs + since.binned).toBeGreaterThan(0);
    expect(words(html())).toContain(`Since then: ${since.handoffs} handoff`);
  });

  it("shows a refused change in place of the feedback", () => {
    const { controller, html } = setup();
    const notice = "Memo limit reached (80). Your current policy stays in effect.";
    expect(html({ snapshot: { ...controller.getSnapshot(), notice } })).toContain(`data-notice="true">${notice}`);
  });

  it("counts handoffs apart from cups that are really gone", () => {
    const { controller, run, html } = setup();
    controller.open();
    run(120);
    const { state } = controller.session, markup = html();
    const cell = (key: string) => markup.match(new RegExp(`data-cell="${key}"><dt>[^<]+</dt><dd>([^<]+)</dd>`))?.[1];
    expect(cell("score")).toBe(formatInteger(state.score));
    expect(cell("handoffs")).toBe(formatInteger(state.stats.handoffs));
    expect(cell("binned")).toBe(formatInteger(state.stats.disposed));
    expect(cell("street")).toBe(formatInteger(state.street.cups.length));
    expect(state.stats.removals).toBe(state.stats.handoffs + state.stats.disposed);
    expect(markup).not.toContain("Today’s forecast");
  });

  it("puts the latest entry under the map and the last eight in order in the notes", () => {
    const { controller, run, html } = setup();
    controller.open();
    run(240);
    const { events } = controller.session.state, markup = html();
    expect(events.length).toBeGreaterThan(8);
    expect(words(markup)).toContain(`Live ${clockText(events.at(-1)!.tick)} ${events.at(-1)!.text}`);
    const log = markup.match(/<ol[^>]*aria-label="Latest evidence, newest last"[^>]*>(.*?)<\/ol>/)![1];
    expect([...log.matchAll(/<time>([^<]+)<\/time>/g)].map(match => match[1])).toEqual(events.slice(-8).map(event => clockText(event.tick)));
  });

  it("says when the casebook cannot be read instead of listing files as not opened", () => {
    const { html } = setup();
    const readable = html({ casebook: { book: { curbPingPong: "2026-12-01" }, unreadable: false } });
    expect(readable).toContain("Opened 2026-12-01");
    expect(readable).toContain("0 of 4 this shift");
    const blocked = html({ casebook: { book: { curbPingPong: "2026-12-01" }, unreadable: true } });
    expect(blocked).not.toContain("Opened 2026-12-01");
    expect(blocked).toContain("casebook can’t be read here");
  });
});

describe("the crew", () => {
  const bot = (overrides: Partial<FleetBot>): FleetBot => ({ name: "Olive", x: 0, z: 0, heading: 0, action: "idle", target: null, route: [], ...overrides });

  it("lists every sweeper through a whole shift, each with something to say", () => {
    const { controller, run, html } = setup();
    controller.open();
    for (let n = 0; n < 12; n++) {
      run(39);
      const markup = html();
      for (const sweeper of controller.session.state.sweepers) {
        const cell = markup.match(new RegExp(`data-tone="(\\w+)" data-sweeper="${sweeper.name}">(.*?)</li>`))!;
        expect(cell[2]).toContain(`${Math.round(sweeper.battery)}%`);
        expect(words(cell[2]).toLowerCase()).toContain(sweeper.ward.toLowerCase());
      }
    }
    expect(controller.session.state.sweepers).toHaveLength(FLEET_SIZE);
  });

  it("tells the two errands apart before, during and after the pickup", () => {
    expect(crewStatus("push", bot({ action: "approach", target: 7 }))).toEqual({ tone: "handoff", text: "Off to push cup #7" });
    expect(crewStatus("dispose", bot({ action: "approach", target: 7 }))).toEqual({ tone: "bin", text: "Off to bin cup #7" });
    expect(crewStatus("push", bot({ action: "push", target: 7 }))).toEqual({ tone: "handoff", text: "Pushing cup #7 over the line" });
    expect(crewStatus("dispose", bot({ action: "carry", target: 7 }))).toEqual({ tone: "bin", text: "Carrying cup #7 to a bin" });
    expect(crewStatus("dispose", bot({ action: "tip", target: 7 }))).toEqual({ tone: "bin", text: "Tipping cup #7 into the bin" });
  });

  it("reports power trouble ahead of whatever the body is doing", () => {
    expect(crewStatus("recharge", bot({ action: "approach" }))).toEqual({ tone: "power", text: "Driving to a charger" });
    expect(crewStatus("wait", bot({ action: "approach" }))).toEqual({ tone: "idle", text: "Returning to a post" });
    expect(crewStatus("charging", bot({ status: "charging" }))).toEqual({ tone: "power", text: "Charging" });
    expect(crewStatus("stalled", bot({ status: "stalled" })).tone).toBe("alert");
    expect(crewStatus("towed", bot({ action: "approach", status: "towed" })).tone).toBe("alert");
    expect(crewStatus("wait", undefined)).toEqual({ tone: "idle", text: "Waiting" });
  });
});

describe("the completed shift", () => {
  function ended() {
    const rendered = setup();
    finish(rendered.controller, rendered.run);
    return rendered;
  }

  it("replaces the controls with the result, focusable heading first, and no disabled controls", () => {
    const { controller, view, html } = ended();
    const headingRef = createRef<HTMLHeadingElement>();
    const markup = html({ resultHeadingRef: headingRef });
    const state = controller.session.state;

    expect(markup).toMatch(/<h2 id="city-result-title"[^>]*tabindex="-1"[^>]*>Shift complete<\/h2>/);
    expect(hosts(view({ resultHeadingRef: headingRef })).find(element => element.type === "h2" && element.props.id === "city-result-title")?.props.ref).toBe(headingRef);
    expect(markup).toContain(`Local result · rules v${CLEAN_CITY.simVersion}`);
    expect(markup).toContain("Not filed");
    expect(markup).toContain(formatInteger(state.score));
    expect(markup).toContain("The score counts neither.");
    expect(markup).not.toMatch(/\sdisabled[\s=>]/);
    expect(markup).not.toMatch(/>(Open shift|Pause|Resume)</);
    expect(markup).not.toContain("Clearance pay: ");
    expect(buttons(view()).map(nameOf)).toEqual(["Restart", "Exit", "Play again"]);
    expect(markup).toContain(`dateTime="${DATE}">${DATE} UTC</time>`);
    expect(markup).toContain("Checking this browser’s best score");
    expect(markup).not.toContain("couldn’t save");
    expect(markup).toMatch(/<button type="button"[^>]*aria-expanded="false"[^>]*>Public rankings /);
    expect(boardMock).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("is the v3 engine's own outcome, and matches the replay of its memos", () => {
    const { controller, run, view, html } = setup();
    click(view(), "Open shift");
    run(90);
    click(view(), "Disposal bonus: 4");
    run(SHIFT_TICKS);
    const state = controller.session.state, replayed = replayCity(citySeed(DATE), [...controller.session.memos]);
    expect(CLEAN_CITY.simVersion).toBe(3);
    expect(state.ended).toBe(true);
    expect({ score: state.score, stats: state.stats, cases: state.cases, street: state.street })
      .toEqual({ score: replayed.score, stats: replayed.stats, cases: replayed.cases, street: replayed.street });
    const markup = html();
    expect(markup).toContain(`<strong>${formatInteger(replayed.score)}</strong>`);
    expect(words(markup)).toContain("10:30 Disposal bonus 0 → 4");
  });

  it("hands the filing the shift's contest, its memos and the final score, and only after close", () => {
    const { controller, run, view, props } = setup();
    expect(filings(view())).toEqual([]);
    controller.open();
    run(90);
    controller.setLever("disposal", 4);
    expect(filings(view())).toEqual([]);
    run(SHIFT_TICKS);
    const { state, memos } = controller.session, found = filings(view({ onFiled: vi.fn() }));
    expect(found).toHaveLength(1);
    expect(found[0].props).toEqual({ contest: props().contest, memos, score: state.score, onFiled: expect.any(Function) });
    expect(memos).toHaveLength(2);
    expect(Number.isSafeInteger(state.score)).toBe(true);
    expect(state.score).toBe(replayCity(citySeed(DATE), [...memos]).score);
  });

  it("hands a confirmed receipt on to the standings while filing is open", () => {
    gate.open = true;
    const { controller, view } = ended();
    const onFiled = vi.fn();
    const result = view({ boardVersion: 3, onFiled });
    const [filing] = filings(result);
    expect(filing.props.onFiled).toBe(onFiled);
    expect(filing.props.memos).toBe(controller.session.memos);
    const found = standings(result);
    expect(found).toHaveLength(1);
    expect(found[0].props).toMatchObject({ contest: contestFor(CLEAN_CITY, DATE), boardVersion: 3 });
    expect(onFiled).not.toHaveBeenCalled();
    expect(boardMock).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("says the public board is closed only while filing is closed", () => {
    const { view } = ended();
    expect(saysBoardClosed(view())).toBe(true);
    gate.open = true;
    expect(saysBoardClosed(view())).toBe(false);
    expect(saysBoardClosed(view({ boardVersion: 1, onFiled: vi.fn() }))).toBe(false);
    gate.open = false;
    expect(saysBoardClosed(view())).toBe(true);
  });

  it("shows no Garage in any phase and never saves from the view", () => {
    const { controller, run, html, env } = setup();
    expect(html()).not.toMatch(/garage/i);
    controller.open();
    run(1);
    expect(html()).not.toMatch(/garage/i);
    controller.togglePause();
    expect(html()).not.toMatch(/garage/i);
    controller.togglePause();
    run(SHIFT_TICKS);
    const result = html();
    expect(result).not.toMatch(/garage/i);
    expect(result).toContain("Not filed");
    expect(html()).toEqual(result);
    expect(env.storage).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("leaves the closed streets on the map to look over, with the whole log in order", () => {
    const { controller, html } = ended();
    const { state } = controller.session, markup = html();
    expect(mapProps()).toMatchObject({ playing: false });
    expect(mapProps().frame).toBe(state.street);
    expect(words(markup)).toContain(`${state.street.cups.length} cup`);
    expect(markup).toContain("still on the street at 17:00");
    const log = markup.match(/<ol[^>]*aria-label="Full evidence log"[^>]*>(.*?)<\/ol>/)!;
    expect(log[0]).toContain('tabindex="0"');
    expect([...log[1].matchAll(/<time>([^<]+)<\/time>/g)].map(match => match[1])).toEqual(state.events.map(event => clockText(event.tick)));
  });

  it("keeps the map at the same place in the tree from opening to result, so the street is not rebuilt", () => {
    const { controller, run, props } = setup();
    const path = () => {
      const trail: string[] = [];
      const find = (node: ReactNode, at: string): void => {
        if (Array.isArray(node)) return node.forEach((child, index) => find(child, `${at}/${index}`));
        if (!isValidElement<Props>(node)) return;
        if (node.type === mapMock) trail.push(at);
        else find(node.props.children, `${at}>${typeof node.type === "string" ? node.type : "component"}`);
      };
      find(ShiftView(props()), "");
      return trail;
    };
    const opening = path();
    expect(opening).toHaveLength(1);
    finish(controller, run);
    expect(path()).toEqual(opening);
  });

  it("shows compact score math built only from the sim's own figures", () => {
    const { controller, html } = ended();
    const state = controller.session.state;
    const markup = html();
    expect(markup).toContain("10 × (");
    for (const label of ["Payroll", "Power", "Bin minutes", "Tows", "Costs", `${CLEAN_CITY.scoreLabel}, rounded`]) expect(markup).toContain(label);
    expect(markup).toContain(formatMoney(-state.stats.cost));
  });

  it("adds a rounding note only when cent-rounded costs do not add up to the city's total", () => {
    const { controller, html } = ended();
    const real = controller.session.state;
    const synthetic = (payrollRate: number, powerPrice: number): CityState => ({
      ...real,
      conditions: { ...real.conditions, payrollRate, powerPrice },
      stats: { ...real.stats, activeTicks: 1, battery: 1, binTicks: 0, stalls: 0, cost: Math.round((payrollRate + powerPrice) * 100) / 100 },
    });
    expect(html({ state: synthetic(0.25, 0.5) })).not.toContain("rounds their total once");
    const split = html({ state: synthetic(0.333, 0.333) });
    expect(split).toContain("rounds their total once");
    expect(split).toContain(formatMoney(-0.67));
  });

  it("sums the day up from its counts", () => {
    const stats = controllerStats();
    const line = (handoffs: number, disposed: number) => outcomeLine({ ...stats, handoffs, disposed, removals: handoffs + disposed });
    expect(line(0, 0)).toBe("No cup was cleared all day.");
    expect(line(84, 0)).toBe("84 clearances counted, and not one cup left the street.");
    expect(line(0, 1)).toBe("1 clearance counted, and every one ended in a bin.");
    expect(line(9, 3)).toBe("12 clearances counted. 3 ended in a bin; the rest only changed wards.");
  });

  it("never reports a failed casebook save as saved", () => {
    const { controller, html } = ended();
    const state = { ...controller.session.state, cases: ["curbPingPong"] };
    const note = (casebook: CasebookSave) => html({ state, snapshot: { ...controller.getSnapshot(), casebook } });
    const title = CASES.find(card => card.id === "curbPingPong")!.title;

    const failed = note({ status: "failed" });
    expect(failed).toContain("Not saved");
    expect(failed).not.toContain("Saved to");
    expect(note({ status: "saved", added: ["curbPingPong"] })).toContain(`Saved to this browser’s casebook: ${title}.`);
    expect(note({ status: "unchanged" })).toContain("Already in this browser’s casebook.");
    expect(html({ state: { ...state, cases: [] }, snapshot: { ...controller.getSnapshot(), casebook: { status: "unchanged" } } })).not.toMatch(/casebook/i);
  });

  it("says nothing about the casebook when the save was skipped", () => {
    const { controller, html } = ended();
    const state = { ...controller.session.state, cases: ["curbPingPong"] };
    expect(html({ state, snapshot: { ...controller.getSnapshot(), casebook: { status: "skipped" } } })).not.toMatch(/casebook/i);
  });

  it("uses only Clean City terms, with nothing left of the plaza", () => {
    const { html } = ended();
    const opening = setup().html();
    expect(opening).not.toMatch(/garage/i);
    expect(html()).not.toContain('href="/garage');
    for (const markup of [opening, html()]) {
      for (const term of [...DEPOT_TERMS, ...V2_TERMS]) expect(words(markup), term).not.toMatch(new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
    }
  });
});

const controllerStats = () => setup().controller.session.state.stats;

describe("exit, restart and bad input", () => {
  it("offers Exit and Restart in every phase, and they record nothing", () => {
    const { controller, run, view, env, onExit, onRestart } = setup();
    for (const step of [() => undefined, () => controller.open(), () => finish(controller, run)]) {
      step();
      click(view(), "Exit");
      click(view(), "Restart");
    }
    click(view(), "Play again");
    expect(onExit).toHaveBeenCalledTimes(3);
    expect(onRestart).toHaveBeenCalledTimes(4);
    expect(env.storage).toHaveBeenCalledTimes(1); // the shift's own end-of-shift save, not Exit or Restart
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("shows a deliberate error with Exit and Restart for an impossible date", () => {
    const html = renderToStaticMarkup(<CityShift date="2026-02-29" onExit={vi.fn()} onRestart={vi.fn()} />);
    expect(html).toContain("Shift date not recognised");
    expect(html).toContain("2026-02-29");
    expect(html).toMatch(/>Exit</);
    expect(html).toMatch(/>Restart</);
    expect(mapMock).not.toHaveBeenCalled();
  });
});

describe("lever copy", () => {
  it("states the energy fine as a tenth of a credit per notch", () => {
    expect([0, 1, 5].map(notch => leverEffect("energyFine", notch))).toEqual(["off", "−0.1 per point", "−0.5 per point"]);
  });

  it("matches what the engine pays for a finished errand, with no energy fine in the way", () => {
    const paid = (policy: CityPolicy) => replayCity(citySeed(DATE), [{ tick: 0, incentives: policy }]).street.events;
    const bins = paid({ clearance: 1, disposal: 5, handoffFine: 5, energyFine: 0 }).filter(event => event.kind === "bin");
    const pushes = paid({ clearance: 5, disposal: 0, handoffFine: 1, energyFine: 0 }).filter(event => event.kind === "handoff");
    expect(bins.length).toBeGreaterThan(0);
    expect(pushes.length).toBeGreaterThan(0);
    for (const event of bins) expect(event.credits).toBe(1 + 5);
    for (const event of pushes) expect(event.credits).toBe(5 - 1);
    expect([leverEffect("clearance", 1), leverEffect("disposal", 5), leverEffect("handoffFine", 1)]).toEqual(["+1 per cup", "+5 per bin", "−1 per push"]);
  });
});

describe("stylesheet", () => {
  const css = readFileSync(new URL("./CityShift.module.css", import.meta.url), "utf8");

  it("defines every class the shift uses", () => {
    const used = ["./CityShift.tsx", "./parts.tsx"].flatMap(file =>
      [...readFileSync(new URL(file, import.meta.url), "utf8").matchAll(/styles\.(\w+)/g)].map(match => match[1]));
    const missing = [...new Set(used)].filter(name => !new RegExp(`\\.${name}(?![\\w-])`).test(css));
    expect(missing).toEqual([]);
  });

  it("keeps keyboard focus visible, and clear of the bars that stick to the top", () => {
    expect(css).toMatch(/:focus-visible\s*{\s*outline: 2px solid var\(--teal\)/);
    expect(css).toMatch(/:where\(button, summary, \[tabindex\]\) \{ scroll-margin-top:/);
  });

  it("never covers the map or the shift with a fixed panel", () => {
    expect(css).not.toMatch(/position:\s*fixed/);
  });

  it("gives the map a real height on a phone and the free space on a desktop", () => {
    expect(css).toMatch(/\.scene \{[^}]*height: clamp\(300px, 40\.3svh, 400px\)/);
    expect(css).toMatch(/grid-template-rows: minmax\(0, 1fr\) auto auto;/);
    expect(css).toMatch(/grid-template-columns: minmax\(0, 1fr\) clamp\(336px, 30vw, 460px\)/);
  });

  it("gives the primary action light text that the button reset cannot override", () => {
    expect(css).toMatch(/\.shift :where\(button\) \{[^}]*color: inherit/);
    expect(css).toMatch(/\.action \{[^}]*color: #fff/);
  });

  it("uses no text smaller than 11px", () => {
    const sizes = [...css.matchAll(/(?:font-size:|font:[^;]*?)\s*(\d*\.?\d+)rem/g)].map(match => Number(match[1]));
    expect(sizes.length).toBeGreaterThan(10);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(0.6875);
  });
});
