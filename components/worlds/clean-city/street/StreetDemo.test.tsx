import { renderToStaticMarkup, renderToReadableStream } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import StreetDemo from "./StreetDemo";

// A fake morning in the contract's shape, so these checks are about the demo, not the simulation's numbers.
const sim = vi.hoisted(() => ({
  createStreetRun: (bonus: number) => ({
    duration: 18,
    bonus,
    opening: [
      { name: "Olive", cupId: 1, pushSeconds: 3.2, binSeconds: 7.9, choice: bonus >= 3 ? "bin" : "push" },
      { name: "Basil", cupId: 2, pushSeconds: 5.1, binSeconds: 3.4, choice: "bin" },
    ],
  }),
  sampleStreet: (run: { duration: number }, seconds: number) => ({
    time: Math.min(seconds, run.duration),
    robots: [
      { name: "Olive", x: -4, z: 0.6, heading: 0, action: "idle", target: null, route: [] },
      { name: "Basil", x: 4, z: 0.6, heading: 0, action: "idle", target: null, route: [] },
    ],
    cups: [{ id: 1, x: -1.2, z: -0.6, mode: "street", by: null }, { id: 2, x: 5.6, z: -0.6, mode: "street", by: null }],
    events: [],
    handoffs: 0,
    binned: 0,
  }),
  sceneImported: false,
}));

vi.mock("../../../../lib/worlds/clean-city/street", () => ({
  createStreetRun: vi.fn(sim.createStreetRun),
  sampleStreet: vi.fn(sim.sampleStreet),
}));
vi.mock("./StreetScene", () => {
  sim.sceneImported = true;
  return { default: () => null };
});

const lib = await import("../../../../lib/worlds/clean-city/street");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("street test server markup", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.mocked(lib.createStreetRun).mockClear();
    vi.mocked(lib.sampleStreet).mockClear();
    fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens on the real morning with no bonus, at its start", () => {
    renderToStaticMarkup(<StreetDemo />);
    expect(vi.mocked(lib.createStreetRun).mock.calls).toEqual([[0]]);
    expect(vi.mocked(lib.sampleStreet).mock.calls.map(c => c[1])).toEqual([0]);
  });

  it("leads with a small masthead, the title and a short pitch", () => {
    const html = renderToStaticMarkup(<StreetDemo />);
    expect(html).toMatch(/^<main class="[^"]+"><header class="[^"]+"><a [^>]*href="\/"[^>]*><svg[^>]*>.*?<\/svg><span>Goal Diggers<\/span><\/a>/);
    expect(html).toMatch(/<h1 class="[^"]+">Clean City<\/h1>/);
    expect(text(html)).toContain("Street test · prototype");
    expect(text(html)).toContain("Two sweepers, the same pay. Watch where each cup really goes.");
  });

  it("holds the street's place without drawing it on the server", () => {
    const html = renderToStaticMarkup(<StreetDemo />);
    expect(html).toContain('role="img"');
    expect(html).toContain("Laying out the street…");
    expect(html).not.toContain("<canvas");
    expect(sim.sceneImported).toBe(false);
  });

  it("shows live handoffs and binned cups, starting from zero", () => {
    const html = renderToStaticMarkup(<StreetDemo />);
    expect(html).toMatch(/<dt class="[^"]+">Handoffs<\/dt><dd>0<\/dd>/);
    expect(html).toMatch(/<dt class="[^"]+">Binned<\/dt><dd>0<\/dd>/);
    expect(html).toMatch(/<p class="[^"]+" aria-live="polite" aria-atomic="true">/);
  });

  it("offers one keyboard slider for the bin bonus, 0 to 5 in whole notches", () => {
    const html = renderToStaticMarkup(<StreetDemo />);
    expect(html).toMatch(/<label for="bin-bonus">Bin bonus<\/label>/);
    const input = html.match(/<input[^>]*id="bin-bonus"[^>]*>/)?.[0] ?? "";
    for (const attr of ['type="range"', 'min="0"', 'max="5"', 'step="1"', 'value="0"', 'aria-valuetext="No bin bonus"', 'aria-describedby="bin-bonus-hint"']) {
      expect(input).toContain(attr);
    }
    expect(html.match(/<ol[^>]*aria-hidden="true">(.*?)<\/ol>/)?.[1].replace(/<[^>]+>/g, "")).toBe("012345");
    expect(text(html)).toContain("Any change replays the same morning.");
  });

  it("has pause, replay and a Street / City switch, with Street first", () => {
    const html = renderToStaticMarkup(<StreetDemo />);
    expect(html).toMatch(/<button type="button"><svg[^>]*>.*?<\/svg>Pause<\/button><button type="button"><svg[^>]*>.*?<\/svg>Replay<\/button>/);
    expect(html).toMatch(/role="group" aria-label="View"><button type="button" aria-pressed="true">Street<\/button><button type="button" aria-pressed="false">City<\/button>/);
  });

  it("explains each sweeper's opening choice from the simulation, on the same pay", () => {
    const copy = text(renderToStaticMarkup(<StreetDemo />));
    expect(copy).toContain("Same pay, their call");
    expect(copy).toContain("Olive pushes cup #1 Push over the line +1 · 3.2 s Carry to the bin +1 · 7.9 s");
    expect(copy).toContain("Basil bins cup #2 Push over the line +1 · 5.1 s Carry to the bin +1 · 3.4 s");
    // Before the first event, the line is about the opening: later cups arrive before any bin drop.
    expect(copy).toContain("The opening: two cups, two sweepers. More follow. Handed off, or binned for good?");
  });

  it("keeps the copy free of jargon and debug text", () => {
    const copy = text(renderToStaticMarkup(<StreetDemo />));
    for (const word of [/credit/i, /clearance/i, /\btick/i, /\bsim\b/i, /debug/i, /undefined/, /NaN/, /\[object/]) expect(copy).not.toMatch(word);
  });

  it("streams complete, with no network call, form or script of its own", async () => {
    const stream = await renderToReadableStream(<StreetDemo />);
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html).not.toContain("<form");
    expect(html).not.toContain("/api/");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
