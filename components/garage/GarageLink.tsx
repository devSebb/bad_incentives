import Link from "next/link";
import type { WorldId } from "../../lib/garage";
import styles from "./GarageLink.module.css";

export default function GarageLink({ world }: { world: WorldId }) {
  return <Link href={`/garage?world=${world}`} prefetch={false} className={styles.link}>Garage <span aria-hidden="true">→</span></Link>;
}
