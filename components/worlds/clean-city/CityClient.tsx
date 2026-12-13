"use client";

import { CLEAN_CITY } from "../../../lib/worlds/catalog";
import WorldRoot from "../WorldRoot";
import type { WorldExperiences } from "../registry";
import CityExperience from "./CityExperience";

export const CITY_EXPERIENCES: WorldExperiences = { [CLEAN_CITY.id]: CityExperience };

export default function CityClient() {
  return <WorldRoot worldId={CLEAN_CITY.id} experiences={CITY_EXPERIENCES} />;
}
