import { FLEET_NAMES, type FleetName } from "../../../../lib/worlds/clean-city/fleet";
import { FLEET_SIZE } from "../../../../lib/worlds/clean-city/types";
import { CREW } from "../../../../lib/worlds/clean-city/v3/crew";
import { LOOKS } from "../street/actors/looks";
import styles from "../CityLanding.module.css";

/** Front views of the street models' roofs, recognisable even without colour. */
function Roof({ name }: { name: FleetName }) {
  const { accentDark } = LOOKS[name];
  switch (name) {
    case "Olive": return <>
      <path d="M48 16V8l5-9" fill="none" stroke="#33403e" strokeWidth="2.5" />
      <circle cx="54" cy="-2" r="5" /><circle cx="52.5" cy="-4" r="1.5" fill="#fff1c2" />
      <path d="M29 16h6v6h-6zM43 16h6v6h-6z" />
    </>;
    case "Basil": return <>
      <path d="M27 11Q12 11 14 0Q26 0 27 11Q27-4 42-5Q42 7 27 11" fill="#74b84b" />
      <path d="M16 17Q16 9 28 9H52Q64 9 64 17Z" />
      <rect x="10" y="16" width="60" height="5" rx="2.5" fill={accentDark} />
    </>;
    case "Mint": return <>
      <rect x="21" y="-2" width="5" height="19" rx="2.5" />
      <path d="M21 3l5-2M21 9l5-2" stroke="white" strokeWidth="2" />
      <path d="M20 17a20 14 0 0 1 40 0Z" />
      <path d="M27 17Q30 4 40 3Q35 8 36 17ZM40 3Q52 6 54 17H46Q46 7 40 3" fill="white" />
      <rect x="18" y="16" width="44" height="4" rx="2" fill={accentDark} />
    </>;
    case "Sage": return <>
      <path d="M53 15V4" stroke="#5f8a4a" strokeWidth="3" />
      <path d="M53 13Q45 14 44 7Q51 7 53 13Q55 6 62 7Q61 14 53 13" fill="#83aa65" />
      <path d="M53-8l5 9h-2l4 6H46l4-6h-2Z" />
      <path d="M17 20v-5h9v-5h20v5h17v5Z" />
      <path d="M23 15h34" stroke={accentDark} strokeWidth="3" />
    </>;
    case "Fennel": return <>
      {[-50, -25, 0, 25, 50].map(angle => <g key={angle} transform={`rotate(${angle} 26 13)`}>
        <path d="M26 13V0" stroke="#6fae5c" strokeWidth="1.5" />
        <ellipse cx="26" cy="-2" rx="2" ry="5" fill={angle % 50 ? undefined : "#8ccb74"} />
      </g>)}
      <path d="M8 18L40 7l32 11v3H8Z" fill={accentDark} />
      <path d="M8 17L40 6l32 11Z" />
    </>;
    case "Thyme": return <>
      <path d="M20 8a7 7 0 0 1 12-7ZM48 1a7 7 0 0 1 12 7Z" fill="#f2b63c" stroke={accentDark} />
      <circle cx="40" cy="9" r="12" /><circle cx="40" cy="9" r="9" fill="#fff8e4" />
      <path d="M35 6l5 3 6-4" fill="none" stroke={accentDark} strokeWidth="2" strokeLinecap="round" />
    </>;
    case "Pepper": return <path d="M14 20Q16 8 43 11Q41-7 61-6Q50-2 52 12Q63 13 66 20Z" />;
    case "Dill": return <>
      <path d="M15 20v-6h50v6Z" />
      <path d="M27 14V6L17 0M27 6V-4M27 6l10-6" fill="none" stroke={accentDark} strokeWidth="2" />
      <circle cx="17" cy="0" r="3" /><circle cx="27" cy="-4" r="3" /><circle cx="37" cy="0" r="3" />
    </>;
  }
}

function SweeperPortrait({ name }: { name: FleetName }) {
  const { accent, eye, bristle, bristleDark, blink } = LOOKS[name];
  return (
    <svg viewBox="0 -10 80 88" className={styles.portraitArt} aria-hidden="true">
      <ellipse cx="40" cy="71" rx="30" ry="4" fill="#17171b" opacity=".08" />
      <rect x="12" y="16" width="56" height="40" rx="13" fill="#9fd8c4" />
      <path d="M12 43q2 13 13 13h30q11 0 13-13v-2H12Z" fill="#6fb7a3" />
      <path d="M22 20.5q3-1.5 8-1.5h17" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" opacity=".7" />
      <g fill={accent}><Roof name={name} /></g>
      <rect x="17" y="48" width="46" height="5" rx="2.5" fill={accent} />
      <rect x="19" y="24" width="42" height="20" rx="8" fill="#22302f" />
      <g className={styles.portraitEyes} fill={eye} style={{ animationDelay: `${-blink.offset}s`, animationDuration: `${blink.every}s` }}>
        <rect x="29" y="29" width="5" height="10" rx="2.5" />
        <rect x="46" y="29" width="5" height="10" rx="2.5" />
      </g>
      <path d="M13 61h54l2 8H11Z" fill={bristleDark} />
      <path d="M13 62l-2 8M20 62l-1 9M27 62v9M34 62v9M41 62v9M48 62v9M55 62v9M61 62l1 9M67 62l2 8" stroke={bristle} strokeWidth="4" strokeLinecap="round" />
      <rect x="9" y="57" width="62" height="5" rx="2.5" fill="#33403e" />
    </svg>
  );
}

/** The fleet every public game uses, in the engine's order. */
export default function Roster() {
  return (
    <ul className={styles.roster}>
      {FLEET_NAMES.slice(0, FLEET_SIZE).map(name => (
        <li key={name}>
          <SweeperPortrait name={name} />
          <div>
            <strong>{name}</strong>
            <span className={styles.mono}>{CREW[name].trait}</span>
            <p>{CREW[name].note}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
