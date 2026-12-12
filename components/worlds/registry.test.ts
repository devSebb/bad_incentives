import { createElement, lazy, type ComponentType } from "react";
import { describe, expect, expectTypeOf, it } from "vitest";
import * as registry from "./registry";
import type { WorldExperience, WorldExperienceProps, WorldExperiences } from "./registry";

function Plain({ world }: WorldExperienceProps) {
  return createElement("main", null, world.name);
}
const Lazy = lazy(async () => ({ default: Plain }));

describe("world experience types", () => {
  it("accepts a plain component and a React.lazy component", () => {
    const experiences: WorldExperiences = { plain: Plain, lazy: Lazy };
    expectTypeOf(Plain).toExtend<WorldExperience>();
    expectTypeOf(Lazy).toExtend<WorldExperience>();
    expectTypeOf({ plain: Plain, lazy: Lazy }).toExtend<WorldExperiences>();
    expect(typeof experiences.plain).toBe("function");
    expect(typeof experiences.lazy).toBe("object");
    expect(experiences.lazy).toHaveProperty("$$typeof", Symbol.for("react.lazy"));
  });

  it("rejects components that take other props, and loader functions", () => {
    expectTypeOf<ComponentType<{ title: string }>>().not.toExtend<WorldExperience>();
    expectTypeOf<() => Promise<{ default: ComponentType<WorldExperienceProps> }>>().not.toExtend<WorldExperience>();
  });

  it("exports types only, so it loads no world", () => {
    expect(Object.keys(registry)).toEqual([]);
  });
});
