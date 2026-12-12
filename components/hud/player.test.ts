import { describe, expect, it } from "vitest";
import { filingLine } from "./player";

describe("filing receipt", () => {
  it("ranks this shift, takes percentile over filed shifts, and marks first filed submissions", () => {
    const line = filingLine({ rank: 4, percentile: 33, firstAttempt: true, profit: 120 });
    expect(line).toBe("Filed · this shift ranked #4 · beat 33% of filed shifts · first filed");
    expect(line).not.toContain("best shifts");
    expect(line).not.toContain("managers");
    expect(line).not.toMatch(/first attempt/i);
  });

  it("omits parts the server did not send", () => {
    expect(filingLine({})).toBe("Filed");
    expect(filingLine({ percentile: 0, firstAttempt: false })).toBe("Filed · beat 0% of filed shifts");
  });
});
