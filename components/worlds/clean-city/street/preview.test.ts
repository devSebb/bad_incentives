import { describe, expect, it } from "vitest";
import { streetPreviewAllowed } from "./preview";

describe("street test preview guard", () => {
  it("opens only for a local opt-in", () => {
    expect(streetPreviewAllowed({ CITY_STREET_PREVIEW: "1" })).toBe(true);
  });

  it("stays closed without the flag or with any other value", () => {
    expect(streetPreviewAllowed({})).toBe(false);
    for (const value of ["", "0", "true", "yes", " 1"]) expect(streetPreviewAllowed({ CITY_STREET_PREVIEW: value })).toBe(false);
  });

  it("stays closed on any Vercel environment, even with the flag", () => {
    for (const env of [
      { VERCEL: "1" },
      { VERCEL_ENV: "production" },
      { VERCEL_ENV: "preview" },
      { VERCEL_ENV: "development" },
      { VERCEL: "" },
      { VERCEL_ENV: "" },
    ]) expect(streetPreviewAllowed({ CITY_STREET_PREVIEW: "1", ...env })).toBe(false);
  });
});
