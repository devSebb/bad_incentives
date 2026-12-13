"use client";

import { useMemo } from "react";
import { SHAPES } from "./kit";
import { buildMarks } from "./roadmarks";
import { Batch, Contact, Ground } from "./Town";

/** The working city's ward lines and service stations, drawn with the town's own batches. */
export default function Marks() {
  const { parts, halos, slabs } = useMemo(() => buildMarks(), []);
  return (
    <group name="ward-lines-and-stations">
      <Ground slabs={slabs} />
      {SHAPES.map(s => parts[s].length > 0 && <Batch key={s} shape={s} parts={parts[s]} />)}
      <Contact items={halos} round />
    </group>
  );
}
