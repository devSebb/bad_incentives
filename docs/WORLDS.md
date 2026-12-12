# Worlds

The catalog of all nine worlds. Product rules are in [VISION](VISION.md). Sequencing is in [ROADMAP](ROADMAP.md).

| World | Route | Status | Milestone |
| --- | --- | --- | --- |
| Depot | `/` | Built, default ([entry point](../app/page.tsx)) | n/a |
| Clean City | `/clean-city` | Proposed | M4 |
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

## Depot

- **Art.** Cream editorial isometric model: warm white buildings, a pale blue canal, orange construction tiles.
- **Objective.** Company profit after payroll, refunds, lost parcels and other costs.
- **Robot metric.** Reward credits.
- **Exploit.** Set a damage fine but no loss fine. A damaged parcel can earn more in the canal than at the door.
- **Correction.** Fine losses too. Now the parcel arrives crushed, so the next problem is preventing damage.

## Clean City

- **Art.** Warm Mediterranean cafés and fountains, mint-green machines, painted curbs.
- **Objective.** Sustained cleanliness and resident satisfaction, minus costs.
- **Robot metric.** Items removed from the assigned ward.
- **Exploit.** Two sweepers push one cup back and forth across a painted curb. Both counters rise; the cup is still on the street.
- **Correction.** Reward verified disposal in a bin. A longer trip drains battery and leaves other streets waiting.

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
