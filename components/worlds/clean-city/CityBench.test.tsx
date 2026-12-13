import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { compareOptions, createCity, stepCity } from "../../../lib/worlds/clean-city/sim";
import CityBench from "./CityBench";
import { ATTRACT_SEED } from "./landing/attract";
import { BENCH_POLICIES, formatCredits, moveText, optionText } from "./landing/bench";

// Start the real bench on each preset without needing a DOM to press its radio button.
vi.mock("react", async importOriginal => {
  const react = await importOriginal<typeof import("react")>();
  return { ...react, useState: vi.fn(react.useState) };
});

it.each(BENCH_POLICIES)("shows only available opening rates for $label and matches Olive's live choice", ({ policy, id }) => {
  vi.mocked(useState).mockReturnValueOnce([policy, vi.fn()]);
  const html = renderToStaticMarkup(<CityBench onBegin={vi.fn()} />);
  expect(html).toContain("Olive’s opening choice · 09:00");
  expect(html).not.toMatch(/one cup/i);

  const city = createCity(ATTRACT_SEED, policy);
  const options = compareOptions(policy, city.conditions);
  const rows = [...html.matchAll(/<li[^>]*>(.*?)<\/li>/g)].map(match => match[1]);
  expect(rows).toHaveLength(options.length);
  for (const option of options) {
    const row = rows.find(line => line.includes(optionText(option)))!;
    if (option.label === "recharge") {
      expect(row.replace(/<[^>]+>/g, " ").trim()).toMatch(/^Go and recharge\s+Battery full$/);
      expect(row).not.toMatch(/<i\b|--share/);
    } else {
      expect(row).toContain(`>${formatCredits(option.value)}<`);
      expect(row).toContain("--share:");
      expect(row.includes("Olive&#x27;s pick")).toBe(option.chosen);
    }
  }
  stepCity(city);
  const olive = city.sweepers[0];
  expect(html).toContain(moveText(options.find(option => option.label === olive.action)!));
  if (id === "quiet") expect(olive).toMatchObject({ action: "wait", battery: 100, credits: 0 });
});
