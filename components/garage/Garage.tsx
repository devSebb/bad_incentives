"use client";

import { useSearchParams } from "next/navigation";
import { useLayoutEffect, useState } from "react";
import { equip, FACTORY, ROSTER, type Look, type WorldId } from "../../lib/garage";
import { useGarage, type GarageView } from "../../lib/garage/useGarage";
import GarageOwner from "../account/sync/GarageOwner";
import { accountSync } from "../account/sync/store";
import Fittings from "./bay/Fittings";
import { fitting, saveError, storageIssue } from "./bay/fitting";
import Records, { ServiceRecord } from "./bay/Records";
import Sheet from "./bay/Sheet";
import RobotPreview from "./preview/RobotPreview";
import styles from "./Garage.module.css";

const number = (value: number) => String(value).padStart(2, "0");

type Save = { world: WorldId; name: string; look: Look };

/** To this browser's record. Returns what went wrong, if anything. */
async function equipHere({ world, name, look }: Save): Promise<string | null> {
  try {
    return saveError((await equip(world, name, look)).status);
  } catch {
    return "Couldn’t save this fitting. Check browser storage and try again.";
  }
}

function Inspection({ world, garage }: { world: WorldId; garage: GarageView }) {
  const { status, progress, account } = garage;
  const { identity } = account;
  const signedIn = account.status === "account";
  const [index, setIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  // A try-on or a message belongs to whoever was looking. Neither carries over when someone signs in or out.
  const [draft, setDraft] = useState<{ identity: number; look: Look } | null>(null);
  const [error, setError] = useState<{ identity: number; text: string } | null>(null);
  const crew = ROSTER.filter(robot => robot.world === world);
  const robot = crew[index];
  const fit = fitting(garage, robot, draft?.identity === identity ? draft.look : null);

  function tryOn(look: Look | null) {
    setDraft(look && { identity, look });
    setError(null);
  }

  async function save(look: Look) {
    setSaving(true);
    setError(null);
    const change = { world, name: robot.name, look };
    if (signedIn) {
      const { ok, text, identity: now } = await accountSync.send({ action: "equip", ...change }, identity);
      if (ok) setDraft(null);
      else setError({ identity: now, text });
    } else {
      const text = await equipHere(change);
      if (text) setError({ identity, text });
      else setDraft(null);
    }
    setSaving(false);
  }

  return (
    <>
      <GarageOwner account={account} onRetry={accountSync.refresh} />
      {(status === "blocked" || status === "damaged") && (
        <p role="alert" className={styles.warning}>
          {signedIn ? "Your account’s record couldn’t be read just now. You can still try fittings, but not save them."
            : fit.canRead ? storageIssue.readOnly : storageIssue[status]}
        </p>
      )}
      <div className={styles.bay}>
        <section className={styles.roster} aria-label="Fleet roster">
          <h2 className={styles.label}>Roster <span>/{number(crew.length)}</span></h2>
          <div data-world={world}>
            {crew.map((member, i) => (
              <button type="button" key={member.name} aria-pressed={index === i} disabled={saving}
                onClick={() => {
                  if (i !== index) {
                    tryOn(null);
                    setIndex(i);
                  }
                }}>
                <span aria-hidden="true">{number(i + 1)}</span>{member.name}
                {index === i && <span aria-hidden="true">→</span>}
              </button>
            ))}
          </div>
        </section>
        <section className={styles.plate} aria-labelledby="robot">
          <div className={styles.identity} aria-live="polite">
            <span className={styles.label}>Fig. {number(index + 1)}</span>
            <h2 id="robot">{robot.name}</h2>
            <p><span className={styles.label}>{robot.model}</span>{robot.trait}</p>
          </div>
          <div className={styles.turntable}>
            <RobotPreview robot={robot} look={fit.look} />
          </div>
        </section>
        <Fittings progress={progress} fit={fit} saving={saving}
          error={status === "ready" && error?.identity === identity ? error.text : null}
          onTry={tryOn} onEquip={() => save(fit.look)} onRestore={() => save(FACTORY)} />
        <ServiceRecord name={robot.name} service={fit.service} ready={fit.canRead} signedIn={signedIn} />
      </div>
      <Records progress={progress} ready={fit.canRead} signedIn={signedIn} />
    </>
  );
}

export default function Garage() {
  const world = useSearchParams().get("world") === "clean-city" ? "clean-city" : "depot";
  // Held here, so switching fleets doesn't let go of the account and ask for it again.
  const garage = useGarage();
  // Next hides this page instead of unmounting it. Clear the account's records on the way out, not on the way back.
  useLayoutEffect(() => accountSync.forget, []);
  return (
    <Sheet world={world}>
      <Inspection key={`${world}:${garage.account.identity}`} world={world} garage={garage} />
    </Sheet>
  );
}
