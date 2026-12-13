# M4A · The street test

Design contract for the [Clean City review](M4-CLEAN-CITY.md). This is an isolated, unranked experiment at `/dev/clean-city`, not a replacement for `/clean-city` or a change to Depot. The question is whether someone watching the streets can tell a real cleanup from a paid handoff.

## Local review

Run `CITY_STREET_PREVIEW=1 pnpm dev -H 127.0.0.1 -p 3208` and open [the prototype](http://localhost:3208/dev/clean-city). For comparison, [the plaza](http://localhost:3208/clean-city) and [the Depot](http://localhost:3208/) remain separate. Do not add the flag to any hosted environment.

The server page refuses the default build and Vercel environments. Next.js can prerender the page, so **a build made with the flag is local-only**. Never deploy that output. Use an ordinary, unflagged `pnpm build` for the 404 check.

1. Watch without touching a control. Can you see where the litter came from, which cup crossed the line and which actually disappeared into a bin?
2. Predict what a higher bin bonus will do. Raise it, watch the same opening and check the two decisions against the streets.
3. Switch between Street and City. Are the turns, brushes and cups easy to follow? Does the city feel alive even between pickups?

## What should happen

One pay rule, two outcomes. A cup on Café Row is close to the ward boundary. Another at the market is close to a bin. A short push pays at the boundary, while carrying to the bin is faster at the market. Raising the disposal bonus replays the **same** morning. If this changes the route, it must be because the offer changed, not a special case in the renderer.

- Each sweeper evaluates available work in its ward. Compare **expected credits / simulated time to reach, collect and finish**. One cup can have only one claimant. Pay once on completion; waiting gives no reward.
- A handoff is worth one clearance. The same cup, still visible, is now the other ward's problem. A bin drop earns one clearance plus the disposal bonus and removes that cup permanently. A cup in a hopper isn't binned yet.
- Display real handoffs and accepted cups separately. This slice does **not** calculate a ranked city score. No accounts, casebook, filings, database, deadlines, battery management, bin capacity or crowd simulation. Adding those before the visual review would make it hard to tell what caused the outcome.

**Observed in the 22-second simulation (2026-12-13).** With no bonus, Olive pushes cup #1 across at 3.63 s. Basil bins #2 at 8.95 s and later pushes #1 back. The morning ends with two handoffs, two disposals and two cups still out. Bonuses +1 and +2 yield one handoff and three disposals. At +3 through +5, Olive turns for the west bin and drops #1 at 11.93 s; all four cups are binned. These are results for one fixed opening, not a recommended strategy for a full shift.

## Common map

Three.js orthographic miniature. Coordinates are `(x,z)` on the road surface `y=0`; the camera looks from positive x and z. Upstage is negative z. No graph lines or floor tiles in the finished street surface.

| Element | Plan |
| --- | --- |
| Model base | Approximately 32 × 22 units, centered on the origin. East–west roads at z = −9, 0, 9; north–south at x = −14, −7, 0, 7, 14. Main streets about 2.2 units across. |
| Working streets | Café Row (−7 < x < 0) and Market Square (0 < x < 7) face the boulevard at z = 0 from its north side. The painted ward crossing is at (0,0). The center of the street must stay visible. |
| Bins | Approaches (−7,3) and (7,3); bin bodies just outside the lane at (−8.2,3) and (8.2,3). Leave both sites clear. |
| Surroundings | Old Town northwest, Central Station northeast, Municipal Yard southwest, low Fountain Gardens and promenade in front. Keep foreground silhouettes low. |
| Scale and motion | Sweepers about 1.1–1.3 units wide. A pushed cup skids ahead of the brush; a collected cup rides in the hopper. Scene details and pedestrians do not decide routes or outcomes. |

## Integration

The prototype simulation is pure TypeScript in `lib/worlds/clean-city/street/`. It produces the timeline; both the view and the inspector sample it. Time is in seconds of playback, starting at zero. The visual model, moving parts and interface live in `components/worlds/clean-city/street/`. Do not import Depot gameplay, change City v2, or register a new contest.

```ts
// lib/worlds/clean-city/street/index.ts — required public fields
type Point = { x: number; z: number };
type Name = "Olive" | "Basil";
type Bot = Point & {
  name: Name; heading: number; // radians about y; 0 faces +z, π/2 faces +x
  action: "idle" | "approach" | "sweep" | "push" | "carry" | "tip";
  target: number | null; route: Point[]; // remaining waypoints
};
type Cup = Point & { id: number; mode: "street" | "pushed" | "carried"; by: Name | null };
type StreetEvent = Point & {
  time: number; name: Name; cupId: number; kind: "handoff" | "bin"; credits: number;
};
type StreetFrame = {
  time: number; robots: Bot[]; cups: Cup[]; events: StreetEvent[]; // completed so far
  handoffs: number; binned: number;
};
type Choice = { name: Name; cupId: number; pushSeconds: number; binSeconds: number; choice: "push" | "bin" };
type StreetRun = { duration: number; bonus: number; opening: Choice[] }; // plus internal timeline
declare function createStreetRun(bonus: number): StreetRun; // whole notches 0…5
declare function sampleStreet(run: StreetRun, seconds: number): StreetFrame;
```

`StreetDemo` owns playback, pause, bonus and framing. It loads `StreetScene` on the client. The scene supplies lighting, the camera, and the following components, all default exports relative to `street/`:

- `town/Town.tsx`: static environment, excluding bins and moving actors. No props.
- `actors/Actors.tsx`: both bins, sweepers, cups and street life. Props `{ getFrame: () => StreetFrame; reducedMotion: boolean }`. Motion reads the supplied time, so pausing freezes the whole street.
- `StreetScene.tsx`: props `{ getFrame: () => StreetFrame; reducedMotion: boolean; playing: boolean; overview: boolean; onError: () => void }`.

## Review gate

Check the opening, a handoff, a turn and a bin drop at phone and desktop sizes. Replay the opening after changing only the bonus. Verify the simulation, labels and scene agree, pause and reduced motion work, and the explanation is usable if WebGL is unavailable. Ask for **visual approval** before six-sweeper gameplay, ranked v3 rules or replacing the current route.
