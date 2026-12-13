import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import AccountRoute, { metadata } from "../../app/account/page";
import type { AccountState, HistoryItem } from "../../lib/account/types";
import { EMPTY } from "../../lib/garage/model";
import { CLEAN_CITY, DEPOT, contestFor } from "../../lib/worlds/catalog";
import { AccountPage } from "./Account";
import AccountLink from "./AccountLink";
import { actionFor } from "./Door";
import { PAGE, scoreText } from "./Log";
import { hasOriginalPlayer, originalPlayer } from "./player";
import { BLANK, type SessionView, type Step } from "./session";

const ME = "crew@example.com", PLAYER = "3f0c8a52-6a0e-4c1e-9b57-0d8d2f7a1c11";
const OUT: AccountState = { available: true, email: null, guest: false, profile: null };
const session = { send: vi.fn(), go: vi.fn(), refresh: vi.fn() };

const filed: HistoryItem = {
  contest: contestFor(DEPOT, "2026-12-11"), score: -1532.4, ranked: true, firstFiled: true,
  cases: ["canal", "retired-case"], savedAt: "2026-12-12T01:30:00+00:00",
};
const saved: HistoryItem = {
  contest: contestFor(CLEAN_CITY, "2026-12-10"), score: 1385, ranked: false, firstFiled: false,
  cases: ["verifiedBinRun"], savedAt: "2026-12-10T18:00:00Z",
};
const account = (total = 2, history = [filed, saved]): AccountState => ({
  available: true, email: ME, guest: false,
  profile: {
    total, history,
    progress: {
      ...EMPTY, shifts: 41, days: 12, filings: 9, filedDays: 6, looks: { "depot:Pip": { paint: "signal", pin: "none" } },
      medals: EMPTY.medals.map((medal, i) => i === 0 ? { ...medal, earned: true, current: 1 } : medal),
    },
  },
});

const render = (view: Partial<SessionView> = {}, found = false) =>
  renderToStaticMarkup(<AccountPage view={{ ...BLANK, ...view }} session={session} found={found} />);
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

afterEach(() => {
  expect(session.send, "rendering never sends anything").not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("/account before anyone is known", () => {
  it("prerenders a shell with no request, no identity and both ways to play", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const html = renderToStaticMarkup(<AccountRoute />);
    expect(fetch).not.toHaveBeenCalled();
    expect(html).toContain("<h1>Player <em>Account</em></h1>");
    expect(words(html)).toContain("You don’t need an account.");
    expect(html).toMatch(/<a href="\/">Play the Depot/);
    expect(html).toMatch(/<a href="\/clean-city">Play Clean City/);
    expect(html).toContain('href="/garage"');
    expect(html).toMatch(/<noscript>.*needs JavaScript/);
    expect(html).not.toContain("<form");
    expect(metadata).toMatchObject({ title: "Player Account — Goal Diggers", openGraph: { url: "/account" } });
  });

  it("keeps guest play in reach when accounts are missing or can't be reached", () => {
    const off = render({ account: { ...OUT, available: false } }), offline = render({ problem: "Can’t reach the account service." });
    expect(off).toContain("Accounts aren’t available here.");
    expect(off).toContain("Check again</button>");
    expect(offline).toContain("Can’t reach the account service.");
    expect(offline).toContain("Try again</button>");
    for (const html of [off, offline]) {
      expect(html).toContain("Play the Depot");
      expect(html).toContain("Play Clean City");
      expect(html).not.toContain("<form");
    }
  });
});

describe("the forms", () => {
  const fields: Record<Step, string[]> = {
    signin: ["email", "password"], signup: ["email"], verify: ["email", "code", "password"],
    forgot: ["email"], reset: ["email", "code", "password"],
  };

  it.each(Object.entries(fields) as [Step, string[]][])("labels every %s field, marks one to focus and warns about the test inbox", (step, names) => {
    const html = render({ account: OUT, step });
    const inputs = html.match(/<input[^>]*>/g) ?? [];
    expect(inputs.map(input => input.match(/name="([^"]+)"/)?.[1])).toEqual(names);
    for (const input of inputs) {
      expect(html).toContain(`<label for="${input.match(/ id="([^"]+)"/)![1]}">`);
      expect(input).toContain("required");
    }
    expect(html.match(/data-focus/g)).toHaveLength(1);
    expect(html).not.toContain("autofocus");
    expect(html.match(/type="submit"/g)).toHaveLength(1);
    expect(words(html)).toContain("Codes go to a test inbox on this computer, never to a real mailbox.");
    expect(html).toMatch(/<a href="http:\/\/127\.0\.0\.1:56424" target="_blank" rel="noreferrer">/);
    expect(html).toContain("Play the Depot");
  });

  it("carries the address to the code and puts focus on the code", () => {
    const html = render({ account: OUT, step: "verify", email: ME });
    expect(html).toContain(`value="${ME}"`);
    expect(html.match(/<input[^>]*data-focus[^>]*>/)?.[0]).toContain('name="code"');
    expect(html).toContain('autoComplete="one-time-code"');
  });

  it("asks for ten characters only when choosing a password", () => {
    const password = (step: Step) => render({ account: OUT, step }).match(/<input[^>]*type="password"[^>]*>/)?.[0];
    expect(password("signup"), "asking for a code never takes a password").toBeUndefined();
    for (const step of ["verify", "reset"] as const) {
      expect(password(step)).toContain('minLength="10"');
      expect(password(step)).toContain('autoComplete="new-password"');
    }
    expect(password("signin")).not.toContain("minLength");
    expect(password("signin")).toContain('autoComplete="current-password"');
  });

  it("sends each form's own fields and nothing else, even if the browser fills in more", () => {
    const data = new FormData();
    for (const [name, value] of [["email", ` ${ME} `], ["code", "123 456"], ["password", " spaced password "]]) data.set(name, value);
    const password = " spaced password ", code = "123456";
    expect(actionFor("signup", data)).toEqual({ action: "signup", email: ME });
    expect(actionFor("forgot", data)).toEqual({ action: "forgot", email: ME });
    expect(actionFor("verify", data)).toEqual({ action: "verify", email: ME, code, password });
    expect(actionFor("reset", data)).toEqual({ action: "reset", email: ME, code, password });
    expect(actionFor("signin", data)).toEqual({ action: "signin", email: ME, password });
  });

  it("says that the password comes with the code", () => {
    expect(words(render({ account: OUT, step: "signup" }))).toContain("You choose a password when you enter the code sent to it.");
    expect(words(render({ account: OUT, step: "verify" }))).toContain("Enter the six-digit code and choose a password.");
  });

  it("puts a failure beside its form and announces notices", () => {
    const html = render({ account: OUT, error: { action: "signin", text: "Wrong email or password." }, notice: "Signed out." });
    expect(html).toMatch(/<form.*<p role="alert"[^>]*>Wrong email or password\.<\/p>.*<\/form>/);
    expect(html).toMatch(/<p role="status"[^>]*>Signed out\.<\/p>/);
    expect(render({ account: OUT, step: "forgot", error: { action: "signin", text: "Wrong" } })).not.toContain("Wrong");
  });

  it("shows work in progress without switching the button off under the keyboard", () => {
    const html = render({ account: OUT, busy: "signin" });
    expect(html).toMatch(/<button type="submit"[^>]*aria-disabled="true">Signing in…<\/button>/);
    expect(html).not.toMatch(/<button type="submit"[^>]* disabled/);
  });

  it("offers earlier filings only once signed in, whatever this browser holds", () => {
    for (const step of Object.keys(fields) as Step[]) {
      for (const guest of [false, true]) {
        const html = render({ account: { ...OUT, guest }, step }, true);
        expect(html).not.toContain("Find filed shifts");
        expect(html).not.toContain("Link guest shifts");
        expect(html).not.toContain('type="checkbox"');
      }
    }
    expect(render({ account: account() }, true)).toContain("Find filed shifts</button>");
  });

  it("mentions a waiting guest session without linking it", () => {
    expect(render({ account: OUT })).not.toContain("Guest shifts waiting");
    expect(words(render({ account: { ...OUT, guest: true } }))).toContain("Sign in, then choose to link it.");
  });
});

describe("the private record", () => {
  it("shows totals, medals, looks and a log that separates filed from private shifts", () => {
    const html = render({ account: account() }), copy = words(html);
    expect(html).toContain(`>${ME}</h2>`);
    expect(copy).toContain("Distinct shifts 41 Active UTC days 12");
    expect(copy).toContain("Distinct filings 9 Ranked UTC days 6");
    expect(copy).toContain(`1 of ${EMPTY.medals.length} earned`);
    expect(copy).toContain("1 saved look.");
    expect(html).toMatch(/<a href="\/garage">Open the Garage/);
    const rows = html.slice(html.indexOf("<tbody>"), html.indexOf("</tbody>"));
    expect(words(rows).trim()).toBe(
      "2026-12-11 Depot v3 −$1,532 First filed 2026-12-12 The Canal Strategy 2026-12-10 Clean City v3 1,385 Private 2026-12-10 Verified Bin Run",
    );
    expect(rows.match(/data-filed="true"/g)).toHaveLength(1);
    expect(words(render({ account: account(1, [{ ...filed, firstFiled: false }]) }))).toContain(" Filed 2026-12-12");
    expect(html, "a signed-in page is about the record").not.toContain("You don’t need an account.");
  });

  it("explains an empty log and an unreadable record", () => {
    const empty = render({ account: account(0, []) });
    expect(words(empty)).toContain("No shifts yet.");
    expect(empty).not.toContain("<table");
    expect(words(render({ account: { ...account(), profile: null } }))).toContain("couldn’t be read just now");
  });

  it("pages only as far as the log goes", () => {
    const page = (offset: number, count: number) =>
      render({ account: account(43, Array.from({ length: count }, () => saved)), offset });
    const button = (html: string, name: string) => html.match(new RegExp(`<button[^>]*>(?:(?!</button>).)*${name}.*?</button>`))?.[0] ?? "";
    expect(render({ account: account(PAGE) })).not.toContain("Shift log pages");
    const first = page(0, PAGE), last = page(2 * PAGE, 3);
    expect(first).toContain("1–20 of 43");
    expect(button(first, "Newer")).toContain('disabled=""');
    expect(button(first, "Older")).not.toContain('disabled=""');
    expect(last).toContain("41–43 of 43");
    expect(button(last, "Newer")).not.toContain('disabled=""');
    expect(button(last, "Older")).toContain('disabled=""');
  });

  it("asks for a tick before anything permanent, and names the account it applies to", () => {
    const claim = render({ account: { ...account(), guest: true } }, true);
    expect(words(claim)).toContain(`Link them to ${ME}. This can’t be undone or moved to another account.`);
    expect(claim, "one guest session at a time").not.toContain("Find filed shifts");
    const exchange = render({ account: account() }, true);
    expect(words(exchange)).toContain("A matching nickname isn’t enough.");
    expect(exchange).toContain("Find filed shifts</button>");
    const neither = render({ account: account() });
    expect(neither).toContain("Nothing to link from this browser.");
    for (const [html, ticks] of [[claim, 2], [exchange, 2], [neither, 1]] as const) {
      const boxes = html.match(/<input[^>]*type="checkbox"[^>]*>/g) ?? [];
      expect(boxes).toHaveLength(ticks);
      for (const box of boxes) {
        expect(box).toContain('name="confirm"');
        expect(box).toContain('required=""');
        expect(box).not.toContain("checked");
      }
    }
    const deletion = neither.slice(neither.indexOf("<details"));
    expect(words(deletion)).toContain(`Delete ${ME} and its private records for good.`);
    expect(deletion).toContain('autoComplete="current-password"');
    expect(words(deletion)).toContain("Past public results stay on their boards.");
  });

  it("writes Depot money and City points the way their boards do", () => {
    expect(scoreText({ contest: filed.contest, score: 2194.41 })).toBe("$2,194");
    expect(scoreText({ contest: filed.contest, score: -0.2 })).toBe("$0");
    expect(scoreText({ contest: saved.contest, score: -40 })).toBe("−40");
  });
});

describe("the original filing identity", () => {
  it("is found without being created, changed or believed when malformed", () => {
    const data = new Map<string, string>(), setItem = vi.fn();
    vi.stubGlobal("window", { localStorage: { getItem: (key: string) => data.get(key) ?? null, setItem } });
    expect(hasOriginalPlayer()).toBe(false);
    data.set("gd.player", "Crew");
    expect(originalPlayer()).toBeNull();
    data.set("gd.player", PLAYER);
    expect(originalPlayer()).toBe(PLAYER);
    expect(setItem).not.toHaveBeenCalled();
    vi.stubGlobal("window", { get localStorage() { throw new DOMException("denied", "SecurityError"); } });
    expect(hasOriginalPlayer()).toBe(false);
  });
});

describe("the masthead link", () => {
  it("always has a name, and keeps it when phones show only the badge", () => {
    expect(renderToStaticMarkup(<AccountLink />)).toMatch(/^<a class="[^"]+" href="\/account"><svg[^>]*aria-hidden="true">.*<\/svg><span>Account<\/span><\/a>$/);
    const css = readFileSync(new URL("./AccountLink.module.css", import.meta.url), "utf8");
    const phone = css.slice(css.indexOf("@media (max-width: 469px)"));
    expect(phone).toMatch(/\.link span \{[^}]*clip-path: inset\(50%\)/);
    expect(phone).not.toMatch(/\.link span \{[^}]*display: none/);
    expect(css).toMatch(/\.link \{[^}]*pointer-events: auto/);
  });
});
