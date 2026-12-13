const LOCK = "gd.account.save";
let queue: Promise<unknown> = Promise.resolve();

/**
 * One at a time for anything that can give this browser a guest session or take it away: a guest save, an exchange or a
 * claim. The browser keeps a single guest cookie, so two tabs could each be given one and lose the other's shifts.
 *
 * `run` hears whether the turn covers every tab. Without Web Locks it only covers this one, and then `run` must do nothing
 * that could create a guest session: no guest save, no exchange. Locks don't nest: `run` must never call this.
 */
export async function inTurn<T>(run: (everyTab: boolean) => Promise<T>): Promise<T> {
  const work: { current?: Promise<T> } = {};
  const start = (everyTab: boolean) => work.current ??= run(everyTab);
  try {
    await window.navigator.locks?.request(LOCK, () => start(true));
  } catch {
    // Missing, denied, or `run` itself failed. If it ran, its own promise below says how it went.
  }
  if (work.current) return work.current;
  const next = queue.then(() => start(false));
  queue = next.catch(() => {}); // One failure doesn't hold up the next in line.
  return next;
}
