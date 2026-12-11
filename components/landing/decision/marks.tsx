import type { Control, Option } from "./model";

const marks: Record<Control | Option, string> = {
  speedBonus: "M1 -7 -5 1h4l-1 6 7-9H0Z",
  damageFine: "M-5 -5H5v10H-5ZM1 -5 -1 -1l2 1-2 5",
  lostFine: "M-4 -6h8v6h-8Zm-3 10q2-2 4 0t4 0 4 0",
  safe: "M-5 5 -2 -5M1 5 4 -5M-1 3l.5-1.5M.5-1l.5-1.5",
  shortcut: "m0-6 6 11H-6ZM0 -2v3m0 1.8v.2",
  canal: "M-6 -2q2-2 4 0t4 0 4 0M-6 2q2-2 4 0t4 0 4 0",
  idle: "M-3 -5v10M3 -5v10",
};
export function Glyph({ name }: { name: keyof typeof marks }) {
  return <path className="db-glyph" d={marks[name]} fill="none" stroke="currentColor" strokeWidth={name === "idle" ? 2.5 : 1.35}
    strokeLinecap="round" strokeLinejoin="round" />;
}
export function Icon({ name }: { name: keyof typeof marks }) {
  return <svg viewBox="-9 -9 18 18" width="18" height="18" aria-hidden="true"><Glyph name={name} /></svg>;
}
