import { worldPath, type WorldDefinition } from "../../lib/worlds/catalog";
import styles from "./WorldSelector.module.css";

type WorldSelectorProps = { worlds: readonly WorldDefinition[]; selectedId: string };

export default function WorldSelector({ worlds, selectedId }: WorldSelectorProps) {
  if (worlds.length === 0) return null;
  if (worlds.length === 1) return <span className={styles.label}>{worlds[0].name}</span>;
  return (
    <nav aria-label="Worlds" className={styles.nav}>
      <ul className={styles.list}>
        {worlds.map((world) => (
          <li key={world.id}>
            {world.id === selectedId
              ? <span aria-current="page" className={styles.current}>{world.name}</span>
              : <a href={worldPath(world)} className={styles.link}>{world.name}</a>}
          </li>
        ))}
      </ul>
    </nav>
  );
}
