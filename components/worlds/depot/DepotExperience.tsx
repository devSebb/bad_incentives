"use client";

import GameStage from "@/components/GameStage";
import Hero from "@/components/landing/Hero";
import Sections from "@/components/landing/Sections";
import type { WorldExperienceProps } from "../registry";

export default function DepotExperience({ worldSelector }: WorldExperienceProps) {
  return (
    <GameStage
      renderLanding={({ stage, onBegin }) => (
        <main>
          <Hero stage={stage} onBegin={onBegin} worldSelector={worldSelector} />
          <Sections onBegin={onBegin} />
        </main>
      )}
    />
  );
}
