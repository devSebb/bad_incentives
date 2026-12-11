"use client";

import GameStage from "@/components/GameStage";
import Hero from "@/components/landing/Hero";
import Sections from "@/components/landing/Sections";

export default function HomeClient() {
  return (
    <GameStage
      renderLanding={({ stage, onBegin }) => (
        <main>
          <Hero stage={stage} onBegin={onBegin} />
          <Sections onBegin={onBegin} />
        </main>
      )}
    />
  );
}
