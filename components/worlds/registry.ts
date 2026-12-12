import type { ComponentType, LazyExoticComponent, ReactNode } from "react";
import type { WorldDefinition } from "../../lib/worlds/catalog";

export type WorldExperienceProps = { world: WorldDefinition; worldSelector: ReactNode };
export type WorldExperience = ComponentType<WorldExperienceProps> | LazyExoticComponent<ComponentType<WorldExperienceProps>>;
export type WorldExperiences = Readonly<Record<string, WorldExperience>>;
