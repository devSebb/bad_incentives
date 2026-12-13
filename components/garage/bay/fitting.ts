import { FACTORY, robotKey, type Change, type Look, type RobotInfo, type Snapshot } from "../../../lib/garage";

const same = (a: Look, b: Look) => a.paint === b.paint && a.pin === b.pin;

/** Only the try-on is transient. A clean bay always follows the live browser record. */
export function fitting(snapshot: Snapshot, robot: RobotInfo, draft: Look | null) {
  const { status, progress } = snapshot;
  const key = robotKey(robot.world, robot.name);
  const saved = progress.looks[key] ?? FACTORY;
  const look = draft ?? saved;
  const paint = progress.paints.find(item => item.id === look.paint)!;
  const pin = progress.pins.find(item => item.id === look.pin)!;
  const changed = !same(look, saved);
  const locked = [paint, pin].filter(item => !item.earned);
  return {
    look, paint, pin, changed, locked, status,
    service: progress.service[key],
    canRead: status === "ready" || (status === "blocked" && snapshot.canRead === true),
    canEquip: status === "ready" && changed && !locked.length,
    canRestore: status === "ready" && !same(saved, FACTORY),
    tryOn: (next: Look) => same(next, saved) ? null : next,
  };
}

export const storageIssue = {
  readOnly: "The Garage is read-only. You can view saved records and try fittings, but new progress and changes can’t be saved.",
  blocked: "Browser storage is unavailable. You can try fittings, but changes can’t be saved.",
  damaged: "The Garage record is damaged. It won’t be overwritten. You can still try fittings.",
};

export function saveError(status: Change["status"]) {
  switch (status) {
    case "blocked":
    case "damaged":
      return storageIssue[status];
    case "invalid":
      return "This fitting couldn’t be equipped. Check the unlock requirements and try again.";
    case "saved":
    case "duplicate":
      return null;
  }
}
