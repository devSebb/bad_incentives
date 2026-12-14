import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CLEAN_CITY } from "../../../lib/worlds/catalog";
import { worldCasebookKey } from "../../../lib/worlds/casebook";
import { citySeed, createCity, replayCity } from "../../../lib/worlds/clean-city/sim";
import { FLEET_NAMES } from "../../../lib/worlds/clean-city/fleet";
import { CASES, DEFAULT_POLICY, FLEET_SIZE, LEVERS, MAX_NOTCH } from "../../../lib/worlds/clean-city/types";
import { CREW } from "../../../lib/worlds/clean-city/v3/crew";
import { metadata } from "../../../app/clean-city/page";
import { CITY_EXPERIENCES } from "./CityClient";
import CityExperience, { ShiftLoading } from "./CityExperience";
import CityLanding from "./CityLanding";
import { CaseFilesView } from "./landing/CaseFiles";
import { BENCH_POLICIES, benchOutcome, closedCases, formatCredits, moveText, optionText, readBenchCases } from "./landing/bench";
import { createExample } from "./landing/attract";
import { FLEET_WORD, capitalised, countWord } from "./landing/story";
import type CityMap from "./street/CityMap";
import { LOOKS } from "./street/actors/looks";

const boardSpy = vi.hoisted(() => ({ calls: [] as ({ date?: string } | undefined)[] }));
const mapSpy = vi.hoisted(() => ({ calls: [] as Parameters<typeof CityMap>[0][] }));
/** `undefined` leaves the real catalog gate in force. */
const gate = vi.hoisted(() => ({ open: undefined as boolean | undefined }));

vi.mock("../../../lib/worlds/catalog", async importOriginal => {
  const actual = await importOriginal<typeof import("../../../lib/worlds/catalog")>();
  return { ...actual, get CLEAN_CITY_FILING_OPEN() { return gate.open ?? actual.CLEAN_CITY_FILING_OPEN; } };
});
afterEach(() => { gate.open = undefined; });

const LOCAL_CAPTION = "Everyone plays the same streets each UTC day. Scores are local for now.";
const PUBLIC_CAPTION = "Everyone plays the same streets each UTC day. Finish a shift to post your score with a nickname.";

// The real map renders; the spy only records what the landing hands it.
vi.mock("./street/CityMap", async importOriginal => {
  const { default: ActualMap } = await importOriginal<typeof import("./street/CityMap")>();
  return {
    default: (props: Parameters<typeof ActualMap>[0]) => {
      mapSpy.calls.push(props);
      return <ActualMap {...props} />;
    },
  };
});

// The real hook runs; the spy only records whether a date was asked for.
vi.mock("../../worlds-board/useWorldBoard", async importOriginal => {
  const actual = await importOriginal<typeof import("../../worlds-board/useWorldBoard")>();
  return {
    useWorldBoard: vi.fn((...args: Parameters<typeof actual.useWorldBoard>) => {
      boardSpy.calls.push(args[1]);
      return actual.useWorldBoard(...args);
    }),
  };
});

const render = () => renderToStaticMarkup(<CityLanding onBegin={() => {}} />);
/** Visible text only: tags dropped, entities decoded. */
const text = (html: string) => html
  .replace(/<style[^>]*>[\s\S]*?<\/style>/g, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x27;|&#39;/g, "'")
  .replace(/&quot;/g, "\"")
  .replace(/&amp;/g, "&")
  .replace(/\s+/g, " ");

describe("app/clean-city metadata", () => {
  it("exports the title, description and openGraph overrides for the route", () => {
    expect(metadata.title).toBe("Clean City — Goal Diggers");
    expect(metadata.description).toBe("Pay sweepers to clear their street and the litter turns up on the next one. Set their incentives, never their orders.");
    expect(metadata.openGraph).toMatchObject({
      title: "Clean City — Goal Diggers",
      url: "/clean-city",
      type: "website",
    });
    expect(typeof metadata.openGraph?.description).toBe("string");
  });
});

describe("CityLanding server markup", () => {
  it("reads as a complete page without scripts: title, pitch, the way in and a labelled example", () => {
    const html = render();
    const copy = text(html);
    expect(html).toContain("Clean <em>City</em>");
    expect(copy).toContain("Pay sweepers to clear their street. Watch the litter turn up on the next one.");
    expect(copy).toContain(`${capitalised(FLEET_WORD)} sweepers, ${countWord(LEVERS.length)} levers, no orders.`);
    expect(html).toMatch(/<button[^>]*>Begin shift <span aria-hidden="true">→<\/span><\/button>/);
    expect(html).toContain('href="#how-to-play"');
    expect(html).toContain('id="how-to-play"');
    expect(copy).toContain("Example morning, unscored");
    expect(html).toMatch(/<noscript>.*The shift needs JavaScript\./);
    expect(html, "a control that needs scripts waits for them").not.toContain("Pause the example");
  });

  it("puts the living city in the hero: the engine's opening frame, at 1×, with its real counters", () => {
    mapSpy.calls.length = 0;
    const html = render();
    const hero = html.slice(html.indexOf("<h1"), html.indexOf("Fig. 01"));
    const opening = createExample().getSnapshot();
    expect(mapSpy.calls).toHaveLength(1);
    expect(mapSpy.calls[0]).toMatchObject({ frame: opening.frame, speed: 1 });
    expect(hero).toContain("<figure");
    expect(hero).toContain(`Handoffs <b>${opening.handoffs}</b>`);
    expect(hero).toContain(`Binned <b>${opening.binned}</b>`);
  });

  it("introduces today's browser best without assuming a date, a saved score or public records", () => {
    boardSpy.calls.length = 0;
    const html = render();
    const records = html.slice(html.indexOf("Personal best"));
    expect(text(records)).toContain("Today's board.");
    expect(text(records)).toContain("City board Finish a shift and your best score for the UTC day is kept here, in this browser.");
    expect(records).not.toMatch(/\d{4}-\d{2}-\d{2}|Your best City score|Public rankings|Loading City board|offline/);
    expect(boardSpy.calls).toEqual([]);
  });

  it("is deterministic: two SSR renders produce identical markup", () => {
    expect(render()).toBe(render());
  });

  it("numbers its figures in order and never repeats a heading in its label", () => {
    const figures = [...render().matchAll(/<header[^>]*><span>([^<]+)<\/span><span>Fig\. (\d+)<\/span><\/header><h2[^>]*>([^<]+)<\/h2>/g)];
    expect(figures.map(f => f[2])).toEqual(["01", "02", "03", "04", "05", "06", "07"]);
    for (const [, kicker, n, title] of figures) expect(text(title).toLowerCase(), `Fig. ${n}`).not.toContain(text(kicker).toLowerCase());
    const titles = figures.map(f => f[3]);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it("drops the old square, the old pair of sweepers, and jargon", () => {
    const copy = text(render());
    for (const phrase of [
      /piazza|plaza/i, /\btwo sweepers\b/i, /\b2 sweepers\b/i, /both sweepers/i, /Olive sweeps the west/i,
      /robot metric/i, /sim['’]s own/i, /local filing/i, /filing is not open/i, /on this device/i, /ranked by/i,
    ]) expect(copy).not.toMatch(phrase);
  });

  it("says plainly that City scores are not ranked while filing is closed", () => {
    gate.open = false;
    const copy = text(render());
    expect(copy).toContain(LOCAL_CAPTION);
    expect(copy).not.toContain(PUBLIC_CAPTION);
  });

  it("invites a nickname filing while filing is open", () => {
    gate.open = true;
    const copy = text(render());
    expect(copy).toContain(PUBLIC_CAPTION);
    expect(copy).not.toContain(LOCAL_CAPTION);
  });

  it("captions the board by the catalog's own gate", async () => {
    const actual = await vi.importActual<typeof import("../../../lib/worlds/catalog")>("../../../lib/worlds/catalog");
    expect(text(render())).toContain(actual.CLEAN_CITY_FILING_OPEN ? PUBLIC_CAPTION : LOCAL_CAPTION);
  });

  it("pairs each active sweeper's street portrait with its actual strengths and costs, in fleet order", () => {
    const html = render();
    const roster = html.slice(html.indexOf("One pay slip."), html.indexOf("Fig. 04"));
    const cards = [...roster.matchAll(/<li>(<svg.*?<\/svg>)(.*?)<\/li>/g)];
    const names = cards.map(([, , description]) => description.match(/<strong>([^<]+)<\/strong>/)?.[1]);
    expect(names).toEqual(FLEET_NAMES.slice(0, FLEET_SIZE));
    const { sweepers } = createCity(1);
    expect(names).toEqual(sweepers.map(sweeper => sweeper.name));
    const silhouettes = new Set<string>();
    sweepers.forEach(({ name, trait }, index) => {
      const [, svg, description] = cards[index];
      expect(text(description).trim()).toBe(`${name} ${trait} ${CREW[name].note}`);
      const look = LOOKS[name];
      expect(svg).toContain(`fill="${look.accent}"`);
      expect(svg).toContain(`fill="${look.eye}"`);
      expect(svg).toContain(`stroke="${look.bristle}"`);
      silhouettes.add([...svg.matchAll(/<path d="([^"]+)"/g)].map(match => match[1]).join(" "));
    });
    expect(silhouettes.size).toBe(FLEET_SIZE);
    expect(text(html)).toContain(`${capitalised(FLEET_WORD)} sweepers. One pay slip.`);
    expect(text(roster)).toContain("Speed and battery use vary");
  });

  it("explains citywide crowds, the rush and when a changed rate applies", () => {
    const copy = text(render());
    expect(copy).not.toMatch(/same machine|café demand|cafés are busy/i);
    expect(copy).toContain("crowds, litter waves and where the rush will hit");
    expect(copy).toContain("earn the rates in force when they finish");
  });

  it("explains the catch with the engine's own two prices", () => {
    const html = render();
    const catchText = text(html.slice(html.indexOf("Off my street."), html.indexOf("Fig. 02")));
    const ways = benchOutcome(DEFAULT_POLICY).options.filter(option => option.label === "push" || option.label === "dispose");
    expect(ways).toHaveLength(2);
    for (const option of ways) expect(catchText).toContain(`${optionText(option)} ${formatCredits(option.value)}`);
  });

  it("renders the bench examples, levers, opening rates and full battery status", () => {
    const html = render();
    const bench = html.slice(html.indexOf("Change the pay. Change the move."), html.indexOf("Fig. 03"));
    const copy = text(bench);
    expect(bench.match(/name="city-bench-policy"/g)).toHaveLength(BENCH_POLICIES.length);
    for (const entry of BENCH_POLICIES) expect(copy).toContain(entry.label);
    for (const lever of LEVERS) {
      const input = bench.match(new RegExp(`<input id="city-bench-${lever.id}"[^>]*>`))?.[0] ?? "";
      expect(input, lever.id).toContain('type="range"');
      expect(input, lever.id).toContain(`max="${MAX_NOTCH}"`);
      expect(input, lever.id).toContain(`value="${DEFAULT_POLICY[lever.id]}"`);
      expect(copy).toContain(`${lever.label} ${DEFAULT_POLICY[lever.id]}`);
    }
    const { options, chosen } = benchOutcome(DEFAULT_POLICY);
    expect(copy).toContain("Olive’s opening choice · 09:00");
    expect(copy).toContain(moveText(chosen!));
    expect(copy).toContain("Go and recharge Battery full");
    for (const option of options) {
      const priced = `${optionText(option)}${option.chosen ? " Olive's pick" : ""} ${formatCredits(option.value)}`;
      if (option.label === "recharge") expect(copy).not.toContain(priced);
      else expect(copy).toContain(priced);
    }
    expect(copy).toContain("Credits per simulated minute");
  });

  it("shows the 17:00 formula and why early cleanup matters", () => {
    const copy = text(render());
    expect(copy).toContain("City score = 10 × (cleanliness + satisfaction) − cost");
    expect(copy).toContain("Clean early. It counts all day.");
    expect(copy).toContain("rounds your score to the nearest point");
    expect(copy).toContain("Even cups in transit count.");
    expect(copy).toContain("up to an hour. Bigger crowds");
  });

  it("quotes the bin-minute and tow prices the engine charges", () => {
    const quiet = { clearance: 5, disposal: 5, handoffFine: 5, energyFine: 0 };
    const { stats, conditions } = replayCity(citySeed("2026-12-11"), [{ tick: 0, incentives: quiet }]);
    expect(stats.binTicks).toBeGreaterThan(0);
    const rest = conditions.payrollRate * stats.activeTicks + conditions.powerPrice * stats.battery;
    expect(stats.cost).toBeCloseTo(rest + 0.25 * stats.binTicks + 60 * stats.stalls, 1);
    expect(text(render())).toContain("$0.25 a minute from pickup through tipping into the bin. Each stall costs $60 for a tow.");
  });

  it("states a formula the sim actually uses at 17:00", () => {
    for (const memos of [
      [{ tick: 0, incentives: DEFAULT_POLICY }],
      [{ tick: 0, incentives: { clearance: 1, disposal: 1, handoffFine: 2, energyFine: 1 } }],
    ]) {
      const { score, stats } = replayCity(citySeed("2026-12-11"), memos);
      expect(score).toBe(Math.round(10 * (stats.cleanliness + stats.satisfaction) - stats.cost));
    }
  });

  it("renders every case file, claiming nothing before this browser is read", () => {
    const html = render();
    expect(html.match(/<details/g)).toHaveLength(CASES.length);
    const copy = text(html);
    expect(copy).not.toMatch(/Locked|Opened \d/);
    expect(copy).toContain("Opened dates are kept in this browser only.");
  });
});

describe("CaseFilesView", () => {
  const storage = (book: Record<string, string>) => {
    const data: Record<string, string> = { [worldCasebookKey(CLEAN_CITY.id)]: JSON.stringify(book) };
    return { getItem: (key: string) => data[key] ?? null, setItem: () => { throw new Error("read only"); } };
  };

  it("shows earned dates for opened cases and a hint for locked ones", () => {
    const casebook = readBenchCases(() => storage({ "v3-curbPingPong": "2026-12-10" }));
    const html = renderToStaticMarkup(<CaseFilesView casebook={casebook} />);
    const copy = text(html);
    expect(copy).toContain(`1 of ${CASES.length} opened`);
    expect(html).toContain('<time dateTime="2026-12-10">2026-12-10</time>');
    expect(copy.match(/Locked/g)).toHaveLength(CASES.length - 1);
    for (const entry of closedCases()) {
      const open = entry.id === "curbPingPong";
      expect(copy).toContain(open ? entry.description : entry.hint);
      expect(copy).not.toContain(open ? entry.hint : entry.description); // a locked case keeps its story
    }
  });

  it("labels plaza dates without counting them or revealing the new case", () => {
    const plaza = { verifiedBinRun: "2026-12-01" };
    const render = (book: Record<string, string>) =>
      text(renderToStaticMarkup(<CaseFilesView casebook={readBenchCases(() => storage(book))} />));
    const before = render(plaza);
    expect(before).toContain(`0 of ${CASES.length} opened`);
    expect(before.match(/Locked/g)).toHaveLength(CASES.length);
    expect(before).toContain("Plaza rules: 2026-12-01");
    const binRun = closedCases().find(c => c.id === "verifiedBinRun")!;
    expect(before).toContain(binRun.hint);
    expect(before).not.toContain(binRun.description);

    const after = render({ ...plaza, "v3-verifiedBinRun": "2026-12-11" });
    expect(after).toContain(`1 of ${CASES.length} opened`);
    expect(after).toContain("Opened 2026-12-11");
    expect(after).toContain("Plaza rules: 2026-12-01");
    expect(after).toContain(binRun.description);
  });

  it("explains blocked storage without claiming progress was lost", () => {
    const copy = text(renderToStaticMarkup(<CaseFilesView casebook={{ status: "unavailable" }} />));
    expect(copy).toContain("This browser is blocking site storage, so opened dates can't be shown.");
    expect(copy).not.toMatch(/Locked|lost|deleted|opened \d/i);
  });

  it("shows no count and no locks when storage exists but getItem throws", () => {
    const blocked = {
      getItem: () => { throw new DOMException("The operation is insecure.", "SecurityError"); },
      setItem: () => { throw new Error("read only"); },
    };
    const casebook = readBenchCases(() => blocked);
    expect(casebook).toEqual({ status: "unavailable" });
    const html = renderToStaticMarkup(<CaseFilesView casebook={casebook} />);
    const copy = text(html);
    expect(html.match(/<details/g)).toHaveLength(CASES.length);
    expect(copy).toContain("This browser is blocking site storage, so opened dates can't be shown.");
    expect(copy).not.toMatch(/Locked|\d+ of \d+ opened|Opened \d/);
  });
});

describe("landing CSS", () => {
  const css = readFileSync(new URL("./CityLanding.module.css", import.meta.url), "utf8");
  const depotCss = readFileSync(new URL("../../landing/landing.css", import.meta.url), "utf8");
  const block = (query: string, source = css) => {
    const start = source.indexOf(`@media ${query} {`);
    expect(start, query).toBeGreaterThanOrEqual(0);
    const next = source.indexOf("@media", start + 1);
    return source.slice(start, next === -1 ? undefined : next);
  };
  /** The first rule for a selector, as a property map with CSS spacing and leading zeros evened out. */
  const rule = (source: string, selector: string) => {
    const body = source.match(new RegExp(`(?:^|\\s)${selector.replace(".", "\\.")}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
    expect(body, selector).not.toBe("");
    return new Map(body.split(";").filter(line => line.includes(":")).map(line => {
      const at = line.indexOf(":");
      return [line.slice(0, at).trim(), line.slice(at + 1).trim().replace(/,\s+/g, ",").replace(/(^|[^\d])0\./g, "$1.")] as const;
    }));
  };

  it("lays the masthead out exactly as the Depot does, so the selector stays put between worlds", () => {
    const same = (city: string, depot: string, properties: string[]) => {
      for (const property of properties) {
        expect(rule(css, city).get(property), `${city} ${property}`).toBeDefined();
        expect(rule(css, city).get(property), `${city} ${property}`).toBe(rule(depotCss, depot).get(property));
      }
    };
    same(".mast", ".bi-mast", ["position", "inset", "display", "flex-wrap", "align-items", "align-content", "justify-content", "gap", "min-height", "padding"]);
    same(".brand", ".bi-brand", ["display", "align-items", "gap", "font-size", "font-weight", "letter-spacing"]);
    expect(rule(block("(max-width: 760px)"), ".mast").get("min-height")).toBe(rule(block("(max-width: 760px)", depotCss), ".bi-mast").get("min-height"));
    const small = (query: string, city: string, depot: string) => {
      expect(rule(block(query), city), `${query} ${city}`).toEqual(rule(block(query, depotCss), depot));
    };
    small("(max-width: 559px)", ".brand span", ".bi-brand span");
    small("(max-width: 469px)", ".mast", ".bi-mast");
    small("(max-width: 374px)", ".mast", ".bi-mast");
    small("(max-width: 374px)", ".brand svg", ".bi-brand svg");
  });

  it("puts only the brand and the world selector in the masthead, with no account, Garage or weekly link on the page", () => {
    const html = renderToStaticMarkup(<CityLanding onBegin={() => {}} worldSelector={<nav data-slot="worlds" />} />);
    // The brand, then the selector, with nothing wrapped around it and nothing after it.
    expect(html).toMatch(/<header class="[^"]+"><div class="[^"]+"><svg.*?<\/svg><span>Goal Diggers<\/span><\/div><nav data-slot="worlds"><\/nav><\/header>/);
    expect(html).not.toMatch(/href="\/(account|garage|weekly|challenges)/);
    expect(text(html)).not.toMatch(/garage|account|weekly|challenge|sav(e|ing) privately/i);
    expect(css).not.toMatch(/\.tools\b/);
  });

  it("gives the map a sized box that fills the hero, at least 330px tall on a phone", () => {
    expect(rule(css, ".map").get("position")).toBe("absolute");
    expect(rule(css, ".map").get("inset")).toBe("0");
    expect(rule(css, ".mapBox").get("position")).toBe("relative");
    expect(rule(css, ".mapBox").get("flex")).toBe("1 1 auto");
    expect(rule(css, ".mapBox").get("min-height")).toBe("330px");
    expect(rule(css, ".hero").get("grid-template-columns")).toBe("minmax(0,35fr) minmax(0,65fr)");
  });

  it("stacks each how-to step's title above its text on phones", () => {
    expect(block("(max-width: 760px)")).not.toMatch(/\.steps li\s*\{[^}]*grid-template-columns/);
  });

  it("gives the crew notes three columns on desktop, two on tablets and one on phones", () => {
    expect(rule(css, ".roster").get("grid-template-columns")).toBe("repeat(3,minmax(0,1fr))");
    expect(rule(block("(max-width: 900px)"), ".roster").get("grid-template-columns")).toBe("repeat(2,minmax(0,1fr))");
    expect(rule(block("(max-width: 520px)"), ".roster").get("grid-template-columns")).toBe("1fr");
  });

  it("keeps the mark and worlds on one line at 320px", () => {
    const small = rule(block("(max-width: 374px)"), ".mast");
    expect(small.get("column-gap")).toBe("8px");
    expect(small.get("padding-inline")).toBe("12px");
    expect(rule(block("(max-width: 559px)"), ".brand span").get("clip-path")).toBe("inset(50%)");
  });

  it("never splits a counter from its value", () => {
    expect(rule(css, ".stat").get("white-space")).toBe("nowrap");
    expect(css).toMatch(/\.stat b\s*\{[^}]*font-variant-numeric:\s*tabular-nums;/);
  });
});

describe("CityExperience server markup", () => {
  it("opens on the landing phase and never touches the shift", () => {
    const html = renderToStaticMarkup(<CityExperience world={CLEAN_CITY} worldSelector={<span>pill</span>} />);
    expect(html).toContain("Clean <em>City</em>");
    expect(html).toContain("pill");
    expect(html).not.toContain("Opening the streets");
  });

  it("shows an announced loading state, not a blank, while the shift loads", () => {
    expect(renderToStaticMarkup(<ShiftLoading />)).toMatch(/<p role="status"[^>]*>Opening the streets…<\/p>/);
  });

  it("serves only the Clean City experience at /clean-city", () => {
    expect(Object.keys(CITY_EXPERIENCES)).toEqual([CLEAN_CITY.id]);
  });
});
