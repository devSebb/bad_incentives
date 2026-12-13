/** Controls that already use Space themselves. The shortcut never takes it from them. */
const USES_SPACE = "button, a[href], input, select, textarea, summary, [contenteditable='true'], [role='button'], [role='slider']";

export interface ShortcutEvent {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  defaultPrevented: boolean;
  target: EventTarget | null;
}

/** True when Space should open, pause or resume the shift rather than work a focused control. */
export function isPlayPauseKey(event: ShortcutEvent): boolean {
  if (event.key !== " " || event.defaultPrevented) return false;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  const target = event.target as { closest?: (selector: string) => unknown } | null;
  return typeof target?.closest !== "function" || !target.closest(USES_SPACE);
}

/**
 * Where an arrow key moves focus in a row of notches, or null when the key is not ours. Moving focus
 * never changes the pay: a memo is only sent by pressing a notch, so arrowing past one costs nothing.
 */
export function notchFocus(key: string, from: number, count: number): number | null {
  if (from < 0 || count <= 0) return null;
  if (key === "ArrowRight" || key === "ArrowUp") return Math.min(count - 1, from + 1);
  if (key === "ArrowLeft" || key === "ArrowDown") return Math.max(0, from - 1);
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}
