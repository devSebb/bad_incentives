/** Where litter comes from: six places, each with its own hours, its own kerb spots and its own seeded stream. */
import type { Point, WardId } from "./map";

export type SourceId = "cafeRow" | "marketSquare" | "oldTown" | "centralStation" | "fountainGardens" | "municipalYard";

export type Source = {
  id: SourceId;
  name: string;
  ward: WardId;
  /** Kerb spots its cups land on. */
  spots: readonly Point[];
  /** How busy it is through the day: from each tick on, this multiple of a normal wave. */
  hours: readonly (readonly [tick: number, crowd: number])[];
  /** Ticks after opening before its first wave can start. */
  opens: number;
};

const row = (z: number, ...xs: number[]): Point[] => xs.map(x => ({ x, z }));
const column = (x: number, ...zs: number[]): Point[] => zs.map(z => ({ x, z }));
const at = (hour: number) => (hour - 9) * 60;

export const SOURCES: readonly Source[] = [
  { id: "cafeRow", name: "Café Row", ward: "west", opens: 12, hours: [[at(9), 1.5], [at(11), 0.7], [at(15), 1.2]],
    spots: [...row(-0.8, -5.25, -4.25, -3.25, -2.25), ...row(0.8, -4.75, -2.75)] },
  { id: "marketSquare", name: "Market Square", ward: "east", opens: 24, hours: [[at(9), 0.6], [at(10), 1.5], [at(13), 0.7]],
    spots: [...row(-0.8, 2.25, 3.25, 4.25, 5.25), ...row(0.8, 2.75, 4.75)] },
  { id: "oldTown", name: "Old Town", ward: "west", opens: 40, hours: [[at(9), 0.5], [at(11), 1.4], [at(14), 0.8]],
    spots: [...column(-7.8, -3.75, -2.75, -1.75), ...row(-0.8, -8.75, -9.75, -10.75)] },
  { id: "centralStation", name: "Central Station", ward: "east", opens: 16, hours: [[at(9), 1.4], [at(10), 0.5], [at(15), 1.5]],
    spots: [...column(7.8, -3.75, -2.75, -1.75), ...row(-0.8, 8.75, 9.75, 10.75)] },
  { id: "fountainGardens", name: "Fountain Gardens", ward: "south", opens: 32, hours: [[at(9), 0.4], [at(12), 1.6], [at(14), 1]],
    spots: [...row(8.2, -4.25, -2.25, 2.25, 4.25), ...column(-6.2, 7.25), ...column(6.2, 7.25)] },
  { id: "municipalYard", name: "Municipal Yard", ward: "south", opens: 48, hours: [[at(9), 0.6], [at(13), 1.2], [at(16), 0.6]],
    spots: [...row(8.2, -8.75, -9.75, -10.75, -11.75), ...column(-7.8, 7.25)] },
];

/** How busy a place is at a tick, before the day's own conditions. */
export const crowdAt = (source: Source, tick: number): number => {
  let crowd = 0;
  for (const [from, size] of source.hours) if (tick >= from) crowd = size;
  return crowd;
};

/** Already on the street at 09:00, the same every day: one cup at each place, one for each of the six sweepers. */
export const OPENING_CUPS: readonly Point[] = [
  { x: -2.25, z: -0.8 }, { x: 5.25, z: -0.8 }, { x: 4.75, z: 8.2 }, { x: -7.8, z: -3.75 }, { x: 10.75, z: -0.8 }, { x: -10.75, z: 8.2 },
];
