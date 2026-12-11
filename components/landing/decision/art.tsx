import { Fragment } from "react";
import { Line, Solid } from "@/components/iso/react/draw";
import { Glyph } from "./marks";
import { controls, options } from "./model";
import { dialAngles, knobAngle } from "./view";
import { MAX_NOTCH } from "@/lib/sim/types";
import * as g from "./geometry";
import { DecisionLive } from "./live";
import "@/components/iso/iso.css";
import "./decision.css";

function Assembly({ parts }: { parts: g.Part[] }) {
  return <>{parts.map((part, i) => "line" in part
    ? <Line key={i} d={part.line} tone={part.tone} free={part.free} />
    : <Solid key={i} paths={part.paths} tone={part.tone} className={part.material ? `db-${part.material}` : undefined} />)}</>;
}

const bed = <g key="bed">
  <path className="iso-halo" d={g.shadow} />
  <Assembly parts={g.foundation} />
  <Assembly parts={g.track} />
  {options.map((name, i) => <g key={name} transform={g.laneMarks[i]} color="#7c7a73">
    <g transform="scale(.78)"><Glyph name={name} /></g>
  </g>)}
  <Assembly parts={g.consoleBody} />
  <Assembly parts={g.badge} />
  <g transform={g.engraving} textAnchor="middle" fontFamily="monospace" fill="#79776d">
    <text y="-1" fontSize="4.6" letterSpacing=".8">GD · LAB</text>
    <path d="M-12 1.8h24M-8 4h16" fill="none" stroke="#a19e96" strokeWidth=".6" />
  </g>
</g>;

const knobArt = g.knobs.map((knob, i) => <Fragment key={controls[i]}>
  <Assembly parts={knob.scale} />
  <circle className="db-knob-rim" transform={knob.scaleFace} r="18.3" />
  <g transform={knob.scaleFace} fill="#65615d" fontFamily="monospace" fontSize="3.4" textAnchor="middle">
    {Array.from({ length: MAX_NOTCH + 1 }, (_, n) => {
      const a = knobAngle(n) * Math.PI / 180;
      return <text key={n} x={19.8 * Math.sin(a)} y={-19.8 * Math.cos(a) + 1}>{n}</text>;
    })}
  </g>
  <Assembly parts={knob.knob} />
  <g transform={knob.face} color="#353538"><g transform="scale(.6)"><Glyph name={controls[i]} /></g></g>
</Fragment>);

const robot = <g key="robot">
  <Assembly parts={g.sled} />
  <g transform={g.side} fill="#243c93">
    {[-3, 0, 3].map(y => <rect key={y} x="-7" y={y} width="14" height="1.1" rx=".55" />)}
  </g>
  <g transform={g.face}>
    <rect x="-16" y="-7.5" width="32" height="15" rx="4" fill="#2b478c" />
    <rect x="-15.2" y="-6.7" width="30.4" height="13.4" rx="3.5" fill="#171c2b" />
    <path d="M-11 -4.6h20" stroke="#718199" strokeWidth=".5" opacity=".65" />
    <g fill="#eaf4ff">
      <rect x="-8.8" y="-3" width="3.1" height="5.1" rx="1.55" />
      <rect x="5.8" y="-3" width="3.1" height="5.1" rx="1.55" />
    </g>
    <path d="M-2 2.4q2.2 2.1 4.4-.2" stroke="#a3bbeb" strokeWidth=".85" fill="none" />
  </g>
  <Assembly parts={g.load} />
  <g transform={g.parcelFace}>
    <path d="M6.7 0h4v4.4l-.9-.5-.6.5-.7-.5-.9.5-.9-.5Z" fill="#edd5b1" />
    <path d="M13.4 6.3V3m-.9 1.1.9-1.1.9 1.1m1.3 2.2V3m-.9 1.1.9-1.1.9 1.1m-4.5 3.1h4.7"
      fill="none" stroke="#8e694d" strokeWidth=".4" style={{ vectorEffect: "none" }} />
  </g>
</g>;

const bezel = <g key="bezel">
  <Assembly parts={g.gaugeStand} />
  <g transform={g.gaugeCase.face}>
    <defs>
      <linearGradient id="db-gauge-enamel" gradientUnits="userSpaceOnUse" {...g.gaugeCase.gradient}>
        <stop stopColor="#c5c3bf" /><stop offset=".3" stopColor="#f0eee8" />
        <stop offset=".56" stopColor="#e3e1d9" /><stop offset="1" stopColor="#b7b5af" />
      </linearGradient>
    </defs>
    <path d={g.gaugeCase.barrel} fill="url(#db-gauge-enamel)" stroke="#827f78" strokeWidth=".75" />
    <circle r="32" fill="#deddd8" stroke="#55565b" strokeWidth=".85" />
    <circle r="30.4" fill="#fdfcf9" stroke="#949188" strokeWidth=".65" />
    <circle r="28.8" fill="none" stroke="#c4c0b8" strokeWidth=".55" />
    {Array.from({ length: 31 }, (_, i) => <path key={i} transform={`rotate(${-78 + 5.2 * i})`}
      d={`M0 -28.8v${i % 10 === 0 ? 4 : 2}`} stroke={i % 10 === 0 ? "#45444b" : "#8e8c88"}
      strokeWidth={i % 10 === 0 ? 1.2 : .55} />)}
    {options.map(name => {
      const a = dialAngles[name] * Math.PI / 180;
      return <g key={name} transform={`translate(${21.2 * Math.sin(a)} ${-21.2 * Math.cos(a)}) scale(.54)`}>
        <Glyph name={name} />
      </g>;
    })}
    <path d="M-9 15h18m-15 2h12" stroke="#aba8a1" strokeWidth=".65" fill="none" />
    {[-1, 1].map(sign => <g key={sign} transform={`translate(${sign * 13.8} 20.2)`}>
      <circle r="1.3" fill="#e6e3dd" stroke="#a6a29c" strokeWidth=".55" />
      <path d="m-.8.6 1.6-1.2" stroke="#88847e" strokeWidth=".55" />
    </g>)}
  </g>
</g>;

export function DecisionFigure() {
  return <DecisionLive bed={bed} robot={robot} knobArt={knobArt} bezel={bezel}
    knobPlanes={g.knobs.map(k => ({ face: k.face, target: k.target }))} gaugePlane={g.gaugeCase.face} />;
}
