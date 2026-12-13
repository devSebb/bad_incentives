// Kept outside the stage lifetime: Exit can return to the selector while a Web Lock is held.
// The selector only needs this small module, not either world's shift or the Garage store.
const pending = new Set<Promise<unknown>>();

export function trackShiftWrite<T>(write: Promise<T>): Promise<T> {
  pending.add(write);
  const settled = () => { pending.delete(write); };
  void write.then(settled, settled);
  return write;
}

export function pendingShiftWrites() {
  return pending.size ? Promise.allSettled(pending) : null;
}
