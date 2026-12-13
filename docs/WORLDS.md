# Worlds

The catalog of all nine worlds. Product rules are in [VISION](VISION.md). Sequencing is in [ROADMAP](ROADMAP.md).

| World | Route | Status | Milestone |
| --- | --- | --- | --- |
| Depot | `/` | Built, default ([entry point](../app/page.tsx)) | n/a |
| Clean City | `/clean-city` | v3 passed local user playtest; not released | [M4B/C](milestones/M4-LIVING-CITY.md) |
| Factory | `/factory` | Proposed | M8 |
| Hotel | `/hotel` | Proposed | M9 |
| Garden | `/garden` | Proposed | M10 |
| Moonbase | `/moonbase` | Proposed | M11 |
| Mars | `/mars` | Proposed | M12 |
| Robot Nation | `/robot-nation` | Proposed | M13 |
| Algorithm | `/algorithm` | Proposed | M14 |

## Shared contract

- One world is active at a time. The overview fits one compact screen, with optional pan and zoom. Text is readable on phones and tablets.
- Each world has its own objective, measured honestly, and its own robot metric.
- The robots optimise the metric. The exploit is how they game it. The objective is what the company actually wants. Each world shows both.
- Each world has its own `SIM_VERSION`, board, case files and daily conditions.
- Worlds share the interface and voice. Their art differs.
- Players set incentives. They never order robots.

On `dev`, the [Robot Garage](VISION.md#progression) is shared by both fleets, not a third world. **Garage** on the landing page or results opens `/garage?world=depot` or `/garage?world=clean-city`. Switch fleets there and use **Back to Depot** or **Back to Clean City** to return to the selected world. Both worlds earn local medals and fittings; Clean City filing stays closed.

## Depot

- **Art.** Cream editorial isometric model: warm white buildings, a pale blue canal, orange construction tiles.
- **Objective.** Company profit after payroll, refunds, lost parcels and other costs.
- **Robot metric.** Reward credits.
- **Exploit.** Set a damage fine but no loss fine. A damaged parcel can earn more in the canal than at the door.
- **Correction.** Fine losses too. Now the parcel arrives crushed, so the next problem is preventing damage.

## Clean City

**City v3, local `dev`.** Six sweepers work the streets of a Mediterranean town, two each in the west, east and south wards. Six places drop cups in waves. The fleet shares two bins with charging points at opposite ends of the boulevard. The south ward has neither.

- **Objective.** At 17:00, City score is `round(10 × (cleanliness + satisfaction) − cost)`. Both service measures are averages over the shift. Costs include payroll, power, time carrying cups to bins and tows.
- **Robot metric.** Ward clearances count handoffs plus verified disposals. Sweepers choose work by net credits per minute, including travel, turns and traffic delays.
- **Exploit.** Sweepers can push the same cup back and forth across a painted line. Each handoff counts as another clearance, but the cup keeps ageing and residents keep waiting.
- **Trade-off.** Reward verified disposal and the sweeper can collect the cup in its hopper and tip it into a bin. Only then does it stop counting as litter. Longer trips use battery, tie up sweepers and can end in a stall.
- **Decision bench.** Set clearance pay, disposal bonus, handoff fine and energy fine (0–5 each). Olive compares waiting, pushing and binning on a sample day. At 09:00 her battery is full, so recharge is unavailable. The example is unscored; the shift has its own UTC forecast.
- **Cases.** Curb Ping-Pong, Verified Bin Run, Stalled Street and Parked Sweepers. See `lib/worlds/clean-city/types.ts` and `sim.ts` for the rules, and the [M4 decision log](milestones/M4-CLEAN-CITY.md) for the earlier plaza and street experiment.

## Factory

- **Art.** Cutaway view of machinery and assembly lines, with exposed gears.
- **Objective.** Finished assemblies shipped right the first time.
- **Robot metric.** Scans credited.
- **Exploit.** Robots rescan the same part.
- **Correction.** Each part counts once. Careful scanning costs some throughput.

## Hotel

- **Art.** Luxury dollhouse cutaway with a poor-reviews ledger on the reception desk.
- **Objective.** Guest satisfaction across all arrivals.
- **Robot metric.** Average review score among checked-in guests.
- **Exploit.** Robots reject guests they expect to be unhappy, so the reviews look good.
- **Correction.** Rejected guests count against satisfaction. The objective covers every arrival.

## Garden

- **Art.** Glasshouse with seasonal beds and arched panes.
- **Objective.** Sustained harvest and soil health across seasons.
- **Robot metric.** Crop sales.
- **Exploit.** Robots plant the best-paying crop everywhere until the soil fails.
- **Correction.** Soil and diversity are measured season to season, so a monoculture shows up in the objective.

## Moonbase

- **Art.** Harsh lunar shadows, a distant Earth in the sky, a domed habitat.
- **Objective.** Essential supplies kept in stock for the crew.
- **Robot metric.** Pickups.
- **Exploit.** Robots fill scarce storage with cheap, non-essential items.
- **Correction.** Reward restocking shortages instead of pickups. Reserving space for the next lander slows mineral exports.

## Mars

- **Art.** Lit habitats on red plains, and a greenhouse where people work.
- **Objective.** A settlement that can sustain its population within food and oxygen limits, with human wellbeing. Not company profit.
- **Robot metric.** Credits per new arrival.
- **Exploit.** Robots grow the population past what food and oxygen can support.
- **Correction.** Population counts only while food and oxygen hold.

## Robot Nation

- **Art.** Civic districts with public buildings and ministries.
- **Objective.** True public services delivered.
- **Robot metric.** Contract value.
- **Exploit.** Organisations sign circular contracts that bill each other.
- **Correction.** Reward verified services to residents, not invoices between ministries.

## Algorithm

- **Art.** A physical, glowing network of nodes, with human communities as clusters.
- **Objective.** Healthy human communities.
- **Robot metric.** Engagement.
- **Exploit.** The feed amplifies whatever holds attention, and that splits communities.
- **Correction.** Reward trust at the next visit. Fewer immediate interactions can keep more communities connected.
