"use client";

import { useState } from "react";
import { trackShiftWrite } from "../../garage/integration/pending";
import type { ClosedShift } from "../../garage/integration/shift";
import SaveSlip from "./SaveSlip";
import { accountSync, type Outcome } from "./store";
import { useAccount } from "./useAccount";

/** Offered on results only. Nothing leaves the browser until the player asks. */
export default function SavePrivately({ shift, canLeave }: { shift: ClosedShift; canLeave: boolean }) {
  const account = useAccount();
  const [attempt, setAttempt] = useState<{ shift: ClosedShift; identity: number; outcome: Outcome | null } | null>(null);
  const last = attempt?.shift === shift ? attempt : null;
  // One player's save in progress doesn't hold up the next player's. While checking, nobody else is known to be here.
  const saving = !!last && !last.outcome && (account.status === "checking" || last.identity === account.identity);
  // What one player was told isn't repeated to the next.
  const outcome = last?.outcome?.identity === account.identity ? last.outcome : null;

  async function save() {
    const mine = { shift, identity: account.identity, outcome: null };
    setAttempt(mine);
    const { contest, memos } = shift;
    // Switching worlds unloads the page. Waiting keeps a first guest save and the cookie that comes back with it.
    const outcome = await trackShiftWrite(accountSync.send({ action: "save", contest, memos }, mine.identity));
    setAttempt(now => now === mine ? { ...mine, outcome } : now); // A later attempt keeps its place.
  }

  if (!saving && (account.status === "checking" || !(account.available || outcome))) return null;
  return (
    <SaveSlip signedIn={account.status === "account"} guest={account.guest} saving={saving} outcome={outcome}
      canLeave={canLeave} onSave={save} />
  );
}
