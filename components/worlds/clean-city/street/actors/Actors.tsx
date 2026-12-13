"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { advanceClock, createClock, type Frame, rosterKey, rosterOf } from "./layout";
import { retainStreetMaterials } from "./models";
import Bins from "./Bins";
import Cups from "./Cups";
import Stations from "./Stations";
import StreetLife from "./StreetLife";
import Sweeper from "./Sweeper";

type Props = {
  getFrame: () => Frame;
  reducedMotion: boolean;
  /** Light the service stations at the bins. The street test has no charging. */
  stations?: boolean;
};

/**
 * Everything that moves on the street: both bins, the sweepers, the cups and the background life.
 * Each animation frame reads one frame and its playback time, so pausing playback freezes the whole
 * street and a replay from time 0 starts it over exactly. The only React state is which sweepers are
 * out: two in the street test, four, six or eight in the city. Rendering never feeds back into the
 * simulation.
 */
export default function Actors({ getFrame, reducedMotion, stations = false }: Props) {
  const clock = useRef(createClock());
  const [roster, setRoster] = useState(() => rosterKey(getFrame()));
  const names = useMemo(() => rosterOf(roster), [roster]);
  useEffect(() => retainStreetMaterials(), []);
  // Runs before the actors' own frame callbacks (lower priority first) and never takes over rendering.
  useFrame(() => {
    const frame = getFrame(), key = rosterKey(frame);
    advanceClock(clock.current, frame);
    if (key !== roster) setRoster(key);
  }, -1);
  return (
    <group name="Street actors">
      <Bins clock={clock} reducedMotion={reducedMotion} />
      {stations && <Stations clock={clock} reducedMotion={reducedMotion} />}
      <Cups clock={clock} reducedMotion={reducedMotion} />
      {names.map((name) => <Sweeper key={name} name={name} clock={clock} reducedMotion={reducedMotion} city={stations} />)}
      <StreetLife clock={clock} reducedMotion={reducedMotion} />
    </group>
  );
}
