"use client";

import { Suspense, type ReactNode } from "react";
import { notFound } from "next/navigation";
import { RELEASED_WORLDS, worldById, type WorldDefinition } from "../../lib/worlds/catalog";
import type { WorldExperiences } from "./registry";
import WorldSelector from "./WorldSelector";

type WorldRootProps = {
  worldId: string;
  worlds?: readonly WorldDefinition[];
  experiences: WorldExperiences;
};

function WorldPending({ worldSelector }: { worldSelector: ReactNode }) {
  return (
    <div aria-busy="true" className="min-h-svh bg-[#F7F6F2] text-[#17171B]">
      <header className="flex h-[65px] items-center justify-center px-[22px]">{worldSelector}</header>
      <p role="status" className="px-[22px] text-center font-mono text-[10px] uppercase tracking-[0.18em] text-[#6E6D72]">Loading…</p>
    </div>
  );
}

export default function WorldRoot({ worldId, worlds = RELEASED_WORLDS, experiences }: WorldRootProps) {
  const world = worldById(worldId, worlds);
  if (!world || !Object.hasOwn(experiences, world.id)) notFound();
  const Experience = experiences[world.id];
  const worldSelector = <WorldSelector worlds={worlds} selectedId={world.id} />;
  // A single-experience route must not stream its static landing behind a JS-revealed fallback.
  if (Object.keys(experiences).length === 1) return <Experience key={world.id} world={world} worldSelector={worldSelector} />;
  return (
    <Suspense key={world.id} fallback={<WorldPending worldSelector={worldSelector} />}>
      <Experience key={world.id} world={world} worldSelector={worldSelector} />
    </Suspense>
  );
}
