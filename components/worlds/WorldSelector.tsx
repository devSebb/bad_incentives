import { useRef, useState, type MouseEvent } from "react";
import { worldPath, type WorldDefinition } from "../../lib/worlds/catalog";
import { pendingShiftWrites } from "../garage/integration/pending";
import styles from "./WorldSelector.module.css";

type WorldSelectorProps = { worlds: readonly WorldDefinition[]; selectedId: string };

/** Only a same-tab navigation would unload this document and abandon its pending saves. */
export async function switchWorld(
  event: MouseEvent<HTMLAnchorElement>, intent: { current: number }, setWaiting: (path: string) => void,
) {
  const link = event.currentTarget;
  if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
    || (link.target && link.target.toLowerCase() !== "_self") || link.hasAttribute("download")) return;
  const writes = pendingShiftWrites();
  if (!writes) return;
  event.preventDefault();
  const request = ++intent.current;
  const from = window.location.href, to = link.href;
  setWaiting(link.pathname);
  await writes;
  if (request !== intent.current || !link.isConnected) return;
  setWaiting("");
  if (window.location.href === from && link.href === to) window.location.assign(to);
}

export default function WorldSelector({ worlds, selectedId }: WorldSelectorProps) {
  const intent = useRef(0);
  const [waiting, setWaiting] = useState("");
  if (worlds.length === 0) return null;
  if (worlds.length === 1) return <span className={styles.label}>{worlds[0].name}</span>;
  return (
    <nav aria-label="Worlds" className={styles.nav} onKeyDown={event => {
      if (event.key === "Escape" && waiting) {
        intent.current++;
        setWaiting("");
      }
    }}>
      <ul className={styles.list}>
        {worlds.map((world) => (
          <li key={world.id}>
            {world.id === selectedId
              ? <span aria-current="page" className={styles.current}>{world.name}</span>
              : <a href={worldPath(world)} className={styles.link}
                  onClick={event => switchWorld(event, intent, setWaiting)}>
                  {waiting === worldPath(world) ? "Saving…" : world.name}
                </a>}
          </li>
        ))}
      </ul>
    </nav>
  );
}
