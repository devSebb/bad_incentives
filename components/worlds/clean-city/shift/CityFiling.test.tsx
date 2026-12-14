import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Filing } from "../../../hud/player";
import type { Contest } from "../../../../lib/worlds/catalog";
import type { CityMemo } from "../../../../lib/worlds/clean-city/types";
import { CityFiling } from "./CityFiling";
import { NAME_NEEDED, NETWORK_ERROR, UNCONFIRMED, filingOutcome } from "./CityFiling.helpers";

type Hooks = {
  useState(init: unknown): unknown;
  useRef(init: unknown): unknown;
  useId(): string;
  useLayoutEffect(create: () => unknown, deps?: readonly unknown[]): void;
};

// Node has no DOM renderer and the repo has no DOM test library. The component's own hooks run in a small host
// below, across renders, effects and unmount; everything else (state machine, guards, receipt checks) is real.
const runtime = vi.hoisted(() => ({ root: undefined as Hooks | undefined }));
const gate = vi.hoisted(() => ({ open: true }));
const spies = vi.hoisted(() => ({
  submitFiling: vi.fn<typeof import("../../depot/filing").submitFiling>(),
  getPlayerId: vi.fn(() => "0b7c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d" as string | undefined),
}));

vi.mock("react", async importOriginal => {
  const react = await importOriginal<typeof import("react")>();
  const host = () => runtime.root;
  return {
    ...react,
    useState: (init: unknown) => host()?.useState(init) ?? react.useState(init),
    useRef: (init: unknown) => host()?.useRef(init) ?? react.useRef(init),
    useId: () => host()?.useId() ?? react.useId(),
    useLayoutEffect: (create: () => () => void, deps?: readonly unknown[]) =>
      host() ? host()!.useLayoutEffect(create, deps) : react.useLayoutEffect(create, deps),
  };
});
vi.mock("../../../../lib/worlds/catalog", async importOriginal => ({
  ...await importOriginal<typeof import("../../../../lib/worlds/catalog")>(),
  get CLEAN_CITY_FILING_OPEN() { return gate.open; },
}));
vi.mock("../../depot/filing", async importOriginal => ({
  ...await importOriginal<typeof import("../../depot/filing")>(),
  submitFiling: spies.submitFiling,
}));
vi.mock("../../../hud/player", async importOriginal => ({
  ...await importOriginal<typeof import("../../../hud/player")>(),
  getPlayerId: spies.getPlayerId,
}));

type Props = Record<string, unknown> & { children?: ReactNode };
type Host = ReactElement<Props> & { type: string };
type Found = { el: Host; path: Host[] };

/** Renders one component tree with persistent hook slots, layout effects by dependency, and unmount cleanups. */
class Root implements Hooks {
  private slots: unknown[] = [];
  private effects: { deps?: readonly unknown[]; cleanup?: () => void }[] = [];
  private queued: { create: () => unknown; deps?: readonly unknown[] }[] = [];
  private cursor = 0;
  private rendering = false;
  private dirty = false;
  private ids = 0;
  unmounted = false;
  /** State set outside a render, waiting for the next one. */
  stale = false;
  updates = 0;
  lateUpdates = 0;
  tree: ReactNode = null;

  constructor(private element: ReactElement) { this.render(); }

  useState(init: unknown) {
    const i = this.cursor++;
    if (!(i in this.slots)) this.slots[i] = typeof init === "function" ? (init as () => unknown)() : init;
    const set = (next: unknown) => {
      if (this.unmounted) { this.lateUpdates++; return; }
      const value = typeof next === "function" ? (next as (prev: unknown) => unknown)(this.slots[i]) : next;
      if (Object.is(value, this.slots[i])) return;
      this.slots[i] = value;
      if (this.rendering) this.dirty = true;
      else { this.stale = true; this.updates++; }
    };
    return [this.slots[i], set];
  }

  useRef(init: unknown) {
    const i = this.cursor++;
    if (!(i in this.slots)) this.slots[i] = { current: init };
    return this.slots[i];
  }

  useId() {
    const i = this.cursor++;
    if (!(i in this.slots)) this.slots[i] = `«r${this.ids++}»`;
    return this.slots[i] as string;
  }

  useLayoutEffect(create: () => unknown, deps?: readonly unknown[]) {
    this.queued.push({ create, deps });
  }

  render(element = this.element) {
    this.element = element;
    runtime.root = this;
    try {
      do {
        this.dirty = false;
        this.cursor = 0;
        this.queued = [];
        this.rendering = true;
        this.tree = expand(element);
        this.rendering = false;
      } while (this.dirty);
    } finally {
      this.rendering = false;
      runtime.root = undefined;
    }
    this.stale = false;
    this.queued.forEach(({ create, deps }, i) => {
      const prev = this.effects[i];
      if (prev && deps && prev.deps?.length === deps.length && deps.every((dep, k) => Object.is(dep, prev.deps![k]))) return;
      prev?.cleanup?.();
      const cleanup = create();
      this.effects[i] = { deps, cleanup: typeof cleanup === "function" ? cleanup as () => void : undefined };
    });
  }

  unmount() {
    this.effects.forEach(effect => effect.cleanup?.());
    this.unmounted = true;
    this.tree = null;
  }
}

/** Calls every function component, leaving host elements only. */
function expand(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map(expand);
  if (!isValidElement<Props>(node)) return node;
  if (typeof node.type === "function") return expand((node.type as (props: Props) => ReactNode)(node.props));
  if (typeof node.type !== "string") return expand(node.props.children);
  const { children, ...rest } = node.props;
  const kids = expand(children);
  return createElement(node.type, { ...rest, key: node.key ?? undefined }, ...(Array.isArray(kids) ? kids : [kids]));
}

function walk(node: ReactNode, path: Host[] = [], out: Found[] = []): Found[] {
  if (Array.isArray(node)) node.forEach(child => walk(child, path, out));
  else if (isValidElement<Props>(node) && typeof node.type === "string") {
    out.push({ el: node as Host, path });
    walk(node.props.children, [...path, node as Host], out);
  }
  return out;
}

function text(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join("");
  return isValidElement<Props>(node) ? text(node.props.children) : "";
}

const CONTEST: Contest = { world: "clean-city", date: "2026-12-12", scenario: "daily", simVersion: 3 };
const MEMOS: readonly CityMemo[] = [
  { tick: 0, incentives: { clearance: 2, disposal: 0, handoffFine: 0, energyFine: 1 } },
  { tick: 120, incentives: { clearance: 1, disposal: 4, handoffFine: 3, energyFine: 1 } },
];
const PLAYER = "0b7c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d";
const receipt = (overrides: Record<string, unknown> = {}) => ({ ...CONTEST, rank: 3, percentile: 75, profit: 1234, ...overrides }) as Filing;

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const fetchSpy = vi.fn<typeof fetch>(() => Promise.reject(new Error("No network in tests")));
const storage = { getItem: vi.fn(() => null), setItem: vi.fn() };

function mount(props: Partial<Parameters<typeof CityFiling>[0]> = {}) {
  const onFiled = vi.fn();
  const all = { contest: CONTEST, memos: MEMOS, score: 1234, onFiled, ...props };
  const root = new Root(<CityFiling {...all} />);
  const nodes = () => walk(root.tree);
  const find = (match: (el: Host) => boolean, what: string) => {
    const found = nodes().find(({ el }) => match(el));
    if (!found) throw new Error(`No ${what}. Rendered: ${html()}`);
    return found;
  };
  const html = () => renderToStaticMarkup(<>{root.tree}</>);
  const byId = (id: unknown) => find(el => el.props.id === id, `element #${String(id)}`).el;
  /** Like getByLabelText: the control whose id the label's htmlFor names. */
  const byLabel = (label: string) => byId(find(el => el.type === "label" && text(el) === label, `label "${label}"`).el.props.htmlFor);
  const buttonNamed = (name: string) => find(el => el.type === "button" && text(el).trim() === name, `button "${name}"`);
  const status = () => find(el => el.props.role === "status", "status region").el;
  const disabled = ({ el, path }: Found) => el.props.disabled === true || path.some(p => p.type === "fieldset" && p.props.disabled === true);
  const form = () => find(el => el.type === "form", "form").el;
  const locate = (target: Host) => find(el => el === target, "element");
  /** What a browser does with a press: nothing when disabled, a submit event on the form for a submit button. */
  const press = (name: string) => {
    const found = buttonNamed(name);
    if (disabled(found)) return;
    if (found.el.props.type === "submit") {
      const owner = [...found.path].reverse().find(p => p.type === "form")!;
      (owner.props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
    } else (found.el.props.onClick as () => void)();
  };
  const type = (value: string) => {
    (byLabel("Nickname").props.onChange as (event: { target: { value: string } }) => void)({ target: { value } });
    root.render();
  };
  /** Lets pending promises settle, then renders whatever state they set, as React would. */
  const settle = async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
    if (root.stale) root.render();
  };
  const rerender = (next: Partial<Parameters<typeof CityFiling>[0]>) => root.render(<CityFiling {...all} {...next} />);
  return { root, onFiled, html, byId, byLabel, buttonNamed, status, disabled, form, locate, press, type, settle, rerender };
}

beforeEach(() => {
  gate.open = true;
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubGlobal("window", { localStorage: storage });
});

afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("CityFiling while Clean City filing is closed", () => {
  it("renders nothing and reads or sends nothing", async () => {
    gate.open = false;
    const view = mount();
    expect(view.root.tree).toBeNull();
    expect(view.html()).toBe("");
    expect(renderToStaticMarkup(<CityFiling contest={CONTEST} memos={MEMOS} score={1234} />)).toBe("");
    await view.settle();
    expect(spies.submitFiling).not.toHaveBeenCalled();
    expect(spies.getPlayerId).not.toHaveBeenCalled();
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(view.onFiled).not.toHaveBeenCalled();
  });

});

describe("CityFiling under the real catalog gate", () => {
  it("offers the form exactly when the catalog opens filing, and sends nothing on its own", async () => {
    const actual = await vi.importActual<typeof import("../../../../lib/worlds/catalog")>("../../../../lib/worlds/catalog");
    expect(typeof actual.CLEAN_CITY_FILING_OPEN).toBe("boolean");
    gate.open = actual.CLEAN_CITY_FILING_OPEN;
    const view = mount();
    expect(view.html().includes("File this shift")).toBe(actual.CLEAN_CITY_FILING_OPEN);
    await view.settle();
    expect(spies.submitFiling).not.toHaveBeenCalled();
  });
});

describe("CityFiling when open", () => {
  it("shows a labelled nickname field, the button, the City score and the linked disclosure, and sends nothing", async () => {
    const view = mount();
    const input = view.byLabel("Nickname");
    expect(input.type).toBe("input");
    expect(input.props).toMatchObject({ type: "text", maxLength: 20, autoComplete: "off", required: true, value: "" });
    expect(view.buttonNamed("File this shift").el.props.type).toBe("submit");
    expect(view.buttonNamed("Not now").el.props.type).toBe("button");
    const html = view.html();
    expect(html).toContain("City score");
    expect(html).toContain(">1,234<");
    const disclosure = text(view.byId(view.form().props["aria-describedby"]));
    expect(disclosure).toContain("public Clean City board for 2026-12-12 UTC");
    expect(disclosure).toContain("nickname");
    expect(disclosure).toContain("City score");
    expect(disclosure).toMatch(/policy stays hidden while filing for that day is open, and is shown after it closes/);
    expect(view.buttonNamed("File this shift").el.props["aria-describedby"]).toBe(view.form().props["aria-describedby"]);
    expect(text(view.byId(input.props["aria-describedby"]))).toBe("Up to 20 letters, numbers and simple punctuation.");
    const notice = "Future weekly boards may group this browser’s scores under your latest nickname that week.";
    expect(disclosure).toContain(notice);
    expect(html.replace(notice, "")).not.toMatch(/profit|credits|\$|points|account|weekly|private|streak/i);
    await view.settle();
    expect(spies.submitFiling).not.toHaveBeenCalled();
    expect(spies.getPlayerId).not.toHaveBeenCalled();
  });

  it("formats a negative score with a real minus sign", () => {
    expect(mount({ score: -1234567 }).html()).toContain(">\u22121,234,567<");
  });

  it("renders the same form with React's own hooks on the server", () => {
    const html = renderToStaticMarkup(<CityFiling contest={CONTEST} memos={MEMOS} score={1234} />);
    expect(html).toMatch(/<label for="([^"]+)"[^>]*>Nickname<\/label><input id="\1"/);
    expect(html).toContain('role="status"');
    expect(spies.submitFiling).not.toHaveBeenCalled();
  });

  it("files the trimmed nickname once, confirms a matching receipt, locks the form and calls onFiled once", async () => {
    const request = deferred<Filing>();
    spies.submitFiling.mockReturnValueOnce(request.promise);
    const view = mount();
    view.type("  Ada  ");
    view.press("File this shift");
    expect(spies.submitFiling).toHaveBeenCalledTimes(1);
    const [contest, nickname, memos, player, isCurrentShift, send] = spies.submitFiling.mock.calls[0];
    expect(contest).toBe(CONTEST);
    expect(nickname).toBe("Ada");
    expect(memos).toBe(MEMOS);
    expect(player).toBe(PLAYER);
    expect(send).toBeUndefined();
    expect(spies.getPlayerId).toHaveBeenCalledTimes(1);
    expect(isCurrentShift()).toBe(true);
    request.resolve(receipt());
    await view.settle();
    expect(text(view.status())).toBe("Filed. This shift is on the Clean City board for 2026-12-12 UTC, ranked #3.");
    expect(view.disabled(view.locate(view.byLabel("Nickname")))).toBe(true);
    expect(view.disabled(view.buttonNamed("File this shift"))).toBe(true);
    expect(view.html()).toMatch(/<fieldset[^>]*disabled=""/);
    expect(view.html()).not.toContain("Not now");
    expect(view.onFiled).toHaveBeenCalledTimes(1);
    // Neither the disabled button nor a stray submit from the old tree files again.
    view.press("File this shift");
    (view.form().props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
    await view.settle();
    expect(spies.submitFiling).toHaveBeenCalledTimes(1);
    expect(view.onFiled).toHaveBeenCalledTimes(1);
  });

  it("shows a refusal, keeps onFiled quiet, re-enables the form, and files on a second press", async () => {
    spies.submitFiling.mockResolvedValueOnce({ error: "That name belongs to another manager" }).mockResolvedValueOnce(receipt());
    const view = mount();
    view.type("Ada");
    view.press("File this shift");
    await view.settle();
    expect(text(view.status())).toBe("That name belongs to another manager");
    expect(view.onFiled).not.toHaveBeenCalled();
    expect(view.disabled(view.buttonNamed("File this shift"))).toBe(false);
    expect(view.byLabel("Nickname").props.readOnly).toBe(false);
    view.press("File this shift");
    expect(spies.submitFiling).toHaveBeenCalledTimes(2);
    await view.settle();
    expect(text(view.status())).toMatch(/^Filed\./);
    expect(view.onFiled).toHaveBeenCalledTimes(1);
  });

  it("shows a fixed message when the request itself fails, and lets the player retry", async () => {
    spies.submitFiling.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const view = mount();
    view.type("Ada");
    view.press("File this shift");
    await view.settle();
    expect(text(view.status())).toBe(NETWORK_ERROR);
    expect(view.onFiled).not.toHaveBeenCalled();
    expect(view.disabled(view.buttonNamed("File this shift"))).toBe(false);
  });

  it("sends exactly one request for two presses before the first answer, without relying on a re-render", async () => {
    const request = deferred<Filing>();
    spies.submitFiling.mockReturnValueOnce(request.promise);
    const view = mount();
    view.type("Ada");
    view.press("File this shift");
    view.press("File this shift"); // the same, not yet re-rendered tree: only the ref can stop this one
    expect(spies.submitFiling).toHaveBeenCalledTimes(1);
    await view.settle();
    view.press("File this shift"); // now disabled as well
    expect(spies.submitFiling).toHaveBeenCalledTimes(1);
    request.resolve(receipt());
    await view.settle();
    expect(view.onFiled).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["another contest", { date: "2026-12-11" }],
    ["another rules version", { simVersion: 2 }],
    ["a rank that is not a finite number", { rank: Number.NaN }],
    ["no rank", { rank: undefined }],
    ["another score", { profit: 1200 }],
    ["no score", { profit: undefined }],
  ])("does not confirm a receipt with %s", async (_, overrides) => {
    spies.submitFiling.mockResolvedValueOnce(receipt(overrides));
    const view = mount();
    view.type("Ada");
    view.press("File this shift");
    await view.settle();
    expect(text(view.status())).toBe(UNCONFIRMED);
    expect(view.onFiled).not.toHaveBeenCalled();
    expect(view.disabled(view.buttonNamed("File this shift"))).toBe(false);
  });

  it("asks for a name instead of sending a blank one", async () => {
    const view = mount();
    view.type("   ");
    view.press("File this shift");
    await view.settle();
    expect(spies.submitFiling).not.toHaveBeenCalled();
    expect(spies.getPlayerId).not.toHaveBeenCalled();
    expect(text(view.status())).toBe(NAME_NEEDED);
  });

  it("lets the player skip, keeps the results, and reopen the form", async () => {
    const view = mount();
    view.press("Not now");
    await view.settle();
    expect(text(view.status())).toBe("Not filed. Your results stay on this page.");
    expect(view.html()).toContain(">1,234<");
    expect(view.html()).not.toContain("<form");
    expect(view.buttonNamed("File it after all").el.props.autoFocus).toBe(true);
    view.press("File it after all");
    await view.settle();
    expect(view.byLabel("Nickname").props.autoFocus).toBe(true);
    expect(text(view.status())).toBe("");
    expect(spies.submitFiling).not.toHaveBeenCalled();
  });
});

describe("CityFiling with stale results", () => {
  it("drops an answer that arrives after unmount, without a state update or onFiled", async () => {
    const request = deferred<Filing>();
    spies.submitFiling.mockReturnValueOnce(request.promise);
    const view = mount();
    view.type("Ada");
    view.press("File this shift");
    const isCurrentShift = spies.submitFiling.mock.calls[0][4];
    view.root.unmount();
    expect(isCurrentShift()).toBe(false);
    const updates = view.root.updates;
    request.resolve(receipt());
    await view.settle();
    expect(view.root.lateUpdates).toBe(0);
    expect(view.root.updates).toBe(updates);
    expect(view.onFiled).not.toHaveBeenCalled();
  });

  it.each([
    ["the score", { score: 999 }],
    ["the contest", { contest: { ...CONTEST, date: "2026-12-13" } }],
    ["the memos", { memos: [...MEMOS] }],
  ])("drops the old answer when %s changes, and is idle for the new results", async (_, next) => {
    const first = deferred<Filing>();
    spies.submitFiling.mockReturnValueOnce(first.promise);
    const view = mount();
    view.type("Ada");
    view.press("File this shift");
    await view.settle();
    expect(view.buttonNamed("File this shift").el.props["aria-busy"]).toBe(true);
    const isCurrentShift = spies.submitFiling.mock.calls[0][4];
    view.rerender(next);
    expect(isCurrentShift()).toBe(false);
    expect(text(view.status())).toBe("");
    expect(view.disabled(view.buttonNamed("File this shift"))).toBe(false);
    expect(view.buttonNamed("File this shift").el.props["aria-busy"]).toBe(false);
    const updates = view.root.updates;
    first.resolve(receipt());
    await view.settle();
    expect(view.root.updates).toBe(updates);
    expect(view.onFiled).not.toHaveBeenCalled();
    expect(text(view.status())).toBe("");

    // The new results can be filed on their own press.
    const shown = { ...{ contest: CONTEST, memos: MEMOS, score: 1234 }, ...next };
    spies.submitFiling.mockResolvedValueOnce(receipt({ ...shown.contest, profit: shown.score }));
    view.press("File this shift");
    expect(spies.submitFiling).toHaveBeenCalledTimes(2);
    expect(spies.submitFiling.mock.calls[1].slice(0, 3)).toEqual([shown.contest, "Ada", shown.memos]);
    await view.settle();
    expect(text(view.status())).toMatch(/^Filed\./);
    expect(view.onFiled).toHaveBeenCalledTimes(1);
  });

  /** Pending for CONTEST at 1,234; the parent swaps in `next`; then the old request answers with a valid receipt. */
  async function staleAnswer(next: { contest?: Contest; score?: number }) {
    const old = deferred<Filing>();
    spies.submitFiling.mockReturnValueOnce(old.promise);
    const view = mount();
    view.type("Ada");
    view.press("File this shift");
    await view.settle();
    expect(view.buttonNamed("File this shift").el.props["aria-busy"]).toBe(true);
    view.rerender(next);
    const oldReceipt = receipt();
    // Valid for the old shift: the prop change is the only reason to drop it.
    expect(filingOutcome(CONTEST, 1234, oldReceipt)).toEqual({ kind: "filed", rank: 3 });
    old.resolve(oldReceipt);
    await view.settle();
    return view;
  }

  function expectIdleAndEnabled(view: ReturnType<typeof mount>) {
    expect(view.onFiled).not.toHaveBeenCalled();
    expect(text(view.status())).not.toMatch(/Filed/);
    expect(text(view.status())).toBe("");
    const input = view.locate(view.byLabel("Nickname"));
    expect(view.disabled(input)).toBe(false);
    expect(input.el.props.readOnly).toBe(false);
    const button = view.buttonNamed("File this shift");
    expect(view.disabled(button)).toBe(false);
    expect(button.el.props["aria-busy"]).toBe(false);
    expect(view.html()).not.toMatch(/<fieldset[^>]*disabled/);
  }

  it("discards a valid answer for contest A that arrives after the parent switched to contest B", async () => {
    const contestB: Contest = { ...CONTEST, date: "2026-12-13" };
    const view = await staleAnswer({ contest: contestB });
    expectIdleAndEnabled(view);
    expect(view.html()).toContain("2026-12-13 UTC");
    expect(view.html()).not.toContain("2026-12-12 UTC");
    expect(spies.submitFiling).toHaveBeenCalledTimes(1);
  });

  it("discards a valid answer for score S1 that arrives after the parent switched to score S2", async () => {
    const view = await staleAnswer({ score: 2048 });
    expectIdleAndEnabled(view);
    expect(view.html()).toContain(">2,048<");
    expect(view.html()).not.toContain(">1,234<");
    expect(spies.submitFiling).toHaveBeenCalledTimes(1);
  });

  it("keeps a pending filing when the same contest arrives as a new object", async () => {
    const request = deferred<Filing>();
    spies.submitFiling.mockReturnValueOnce(request.promise);
    const view = mount();
    view.type("Ada");
    view.press("File this shift");
    await view.settle();
    view.rerender({ contest: { ...CONTEST } });
    expect(spies.submitFiling.mock.calls[0][4]()).toBe(true);
    request.resolve(receipt());
    await view.settle();
    expect(text(view.status())).toMatch(/^Filed\./);
    expect(view.onFiled).toHaveBeenCalledTimes(1);
  });
});

describe("CityFiling accessibility", () => {
  it("labels the field, announces status politely, and marks the pending button disabled and busy", async () => {
    const request = deferred<Filing>();
    spies.submitFiling.mockReturnValueOnce(request.promise);
    const view = mount();
    expect(view.byLabel("Nickname").props.id).toBeTruthy();
    expect(view.status().props["aria-live"]).toBe("polite");
    view.type("Ada");
    view.press("File this shift");
    await view.settle();
    const button = view.buttonNamed("File this shift");
    expect(button.el.props.disabled).toBe(true);
    expect(button.el.props["aria-busy"]).toBe(true);
    expect(view.html()).toContain('aria-busy="true"');
    expect(view.byLabel("Nickname").props.readOnly).toBe(true);
    expect(view.disabled(view.buttonNamed("Not now"))).toBe(true);
    expect(text(view.status())).toBe("Filing this shift…");
    request.resolve({ error: "Too many submissions. Try again later." });
    await view.settle();
    expect(view.html()).toMatch(/<p role="status" aria-live="polite"[^>]*>Too many submissions\. Try again later\.<\/p>/);
    expect(view.buttonNamed("File this shift").el.props["aria-busy"]).toBe(false);
  });
});
