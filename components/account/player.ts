const UUID = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

/**
 * The private value this browser filed ranked shifts under. Never show, log or store it anywhere else: holding it is
 * the proof of ownership. Unlike `getPlayerId`, looking for it doesn't create one.
 */
export function originalPlayer(): string | null {
  try {
    const saved = window.localStorage.getItem("gd.player");
    return saved && UUID.test(saved) ? saved : null;
  } catch {
    return null;
  }
}

export const hasOriginalPlayer = () => originalPlayer() !== null;

export function watchPlayer(notify: () => void) {
  window.addEventListener("storage", notify);
  return () => window.removeEventListener("storage", notify);
}
