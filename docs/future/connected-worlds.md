# Connected worlds (future)

Proposed, not scheduled. Links between worlds are noted here now so that early design does not close them off. They do not wait for all worlds to ship. The worlds are in [WORLDS](../WORLDS.md) and the product rules are in [VISION](../VISION.md).

## Idea

- **Connected economies.** Something one world produces becomes an input to another. For example, a Depot delivery could become a supply need at a Mars greenhouse.
- **Careers.** A robot's or manager's history carries across worlds as a cosmetic service record.

The thread is **Nib**, one of the Depot's eight robots (`ROBOT_NAMES` in `lib/design.ts`). In this idea, the Nib that works the Depot later travels to a greenhouse on Mars, and its record follows it. This is an illustration of intent, not a storyline.

## Principles

- Each world stands alone. A linked world must still work without its links.
- No score moves between worlds. A result in one world never changes a rank in another.
- A shared economy gets its own board and `SIM_VERSION`.
- Carried-over records are cosmetic.
- A link is something the player follows, not a forced crossover.

## Open questions

1. Does a linked economy read another world's finished results, or do both run on a shared seed?
2. Are links resolved per shift, per day, or only when a player follows one?
3. Does a career carry only history, or anything a player can use?
4. When a link is unavailable, what does the player see while the standalone world keeps running?
