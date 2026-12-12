"use client";

import { DEPOT } from "../lib/worlds/catalog";
import WorldRoot from "./worlds/WorldRoot";
import DepotExperience from "./worlds/depot/DepotExperience";
import type { WorldExperiences } from "./worlds/registry";

export const HOME_EXPERIENCES: WorldExperiences = { [DEPOT.id]: DepotExperience };

export default function HomeClient({ worldId = DEPOT.id }: { worldId?: string }) {
  return <WorldRoot worldId={worldId} experiences={HOME_EXPERIENCES} />;
}
