import {
  EMPTY, FACTORY, robotKey, type Change, type Completion, type Look, type Progress, type Snapshot, type WorldId,
} from "./model";
import { checkLook, checkReceipt, completion, decode, encode, progress, record, type Book } from "./records";

const KEY = "gd.garage.v1";
const loading: Snapshot = { status: "loading", progress: EMPTY };
const listeners = new Set<() => void>();
let current = loading;

export const getSnapshot = () => current;
export const serverSnapshot = () => loading;

function publish(snapshot: Snapshot) {
  current = snapshot;
  listeners.forEach(notify => notify());
}

function read() {
  let raw;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    return { status: "blocked" as const, progress: EMPTY };
  }
  try {
    const book = decode(raw);
    return { status: "ready" as const, raw, book, progress: progress(book) };
  } catch {
    return { status: "damaged" as const, progress: EMPTY };
  }
}

function locks() {
  try {
    const manager = window.navigator?.locks;
    return typeof manager?.request === "function" ? manager : undefined;
  } catch {
    return undefined; // A restricted context may deny access to the getter.
  }
}

function publishRead({ status, progress }: ReturnType<typeof read>, writable: boolean) {
  if (status === "ready" && !writable) publish({ status: "blocked", canRead: true, progress });
  else publish({ status, progress });
}

function refresh() {
  publishRead(read(), !!locks());
}

function changed(event: StorageEvent) {
  // Events may already be stale. Re-read the current value, including on clear().
  if (event.key === KEY || event.key === null) refresh();
}

export function subscribe(notify: () => void) {
  listeners.add(notify);
  if (listeners.size === 1) {
    window.addEventListener("storage", changed);
    window.addEventListener("pageshow", refresh);
    refresh();
  }
  return () => {
    listeners.delete(notify);
    if (!listeners.size) {
      window.removeEventListener("storage", changed);
      window.removeEventListener("pageshow", refresh);
    }
  };
}

function earned(progress: Progress) {
  return [...progress.medals, ...progress.paints, ...progress.pins].filter(item => item.earned).map(item => item.name);
}

type Edit = (book: Book, before: Progress) => boolean;

function write(edit: Edit): Change {
  const state = read();
  const before = state.progress;
  function unchanged(status: Exclude<Change["status"], "saved">): Change {
    publishRead(state, status !== "blocked");
    return { status, progress: before, unlocked: [] };
  }
  if (state.status !== "ready") return unchanged(state.status);
  const { book } = state;
  let after;
  try {
    if (!edit(book, before)) return unchanged("duplicate");
    after = progress(book);
  } catch {
    return unchanged("invalid");
  }
  try {
    const raw = encode(book);
    // A manual clear can still happen outside the lock.
    if (window.localStorage.getItem(KEY) !== state.raw) return unchanged("blocked");
    window.localStorage.setItem(KEY, raw);
    if (window.localStorage.getItem(KEY) !== raw) return unchanged("blocked");
  } catch {
    return unchanged("blocked");
  }
  const previous = earned(before);
  publish({ status: "ready", progress: after });
  return { status: "saved", progress: after, unlocked: earned(after).filter(name => !previous.includes(name)) };
}

async function update(prepare: () => Edit): Promise<Change> {
  let edit;
  try {
    edit = prepare();
  } catch {
    return { status: "invalid", progress: current.progress, unlocked: [] };
  }
  // localStorage has no atomic compare-and-set. Never write without an exclusive lock.
  const manager = locks();
  if (manager) {
    try {
      return await manager.request(KEY, () => write(edit));
    } catch {
      // Lock denied: the saved record may still be readable.
    }
  }
  const state = read();
  const status = state.status === "damaged" ? "damaged" : "blocked";
  publishRead(state, false);
  return { status, progress: state.progress, unlocked: [] };
}

export function recordCompletion(input: Completion): Promise<Change> {
  return update(() => {
    const shift = completion(input);
    return book => record(book, shift, false);
  });
}

export function recordFiling(input: Completion, receipt: unknown): Promise<Change> {
  return update(() => {
    const shift = completion(input);
    checkReceipt(shift, receipt);
    return book => record(book, shift, true);
  });
}

export function equip(world: WorldId, name: string, look: Look): Promise<Change> {
  return update(() => {
    if (typeof world !== "string" || typeof name !== "string") throw new Error("Invalid robot");
    const key = robotKey(world, name);
    const next = { paint: look.paint, pin: look.pin };
    return (book, before) => {
      checkLook(before, key, next);
      const old = before.looks[key] ?? FACTORY;
      if (old.paint === next.paint && old.pin === next.pin) return false;
      book.looks = { ...book.looks, [key]: next };
      if (next.paint === FACTORY.paint && next.pin === FACTORY.pin) delete book.looks[key];
      return true;
    };
  });
}
