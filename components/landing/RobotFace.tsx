"use client";

import { useEffect, useRef, type CSSProperties } from "react";

/** A little desk portrait. Only visible robots track a fine pointer. */
export function RobotFace({ color, index = 0, model }: { color: string; index?: number; model?: "Sprinter" | "Clerk" | "Gambler" }) {
  const svg = useRef<SVGSVGElement>(null);
  const eyes = useRef<SVGGElement>(null);
  useEffect(() => {
    const node = svg.current;
    if (!node) return;
    const motion = matchMedia("(hover: hover) and (prefers-reduced-motion: no-preference)");
    let visible = false;
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
    observer.observe(node);
    const look = (event: PointerEvent) => {
      if (!visible || !motion.matches) return;
      const box = node.getBoundingClientRect();
      const dx = event.clientX - box.left - box.width / 2;
      const dy = event.clientY - box.top - box.height / 2;
      const d = Math.max(100, Math.hypot(dx, dy));
      eyes.current?.setAttribute("transform", `translate(${3 * dx / d} ${2 * dy / d})`);
    };
    window.addEventListener("pointermove", look, { passive: true });
    return () => { observer.disconnect(); window.removeEventListener("pointermove", look); };
  }, []);

  return (
    <svg ref={svg} aria-hidden="true" viewBox="0 0 80 74" className="bi-face" style={{ "--shell": color, "--delay": `${-index * .7}s` } as CSSProperties}>
      <ellipse cx="40" cy="66" rx="29" ry="4" fill="#17171b" opacity=".09" />
      <g className="bi-robot-body">
        {model === "Gambler" ? <g><rect x="28" y="48" width="24" height="19" rx="7" fill="#33343a"/><path d="M34 60v5m6-5v6m6-6v5" stroke="#63636a" strokeWidth="1.6"/></g>
          : <g fill="#33343a"><rect x="16" y="51" width="13" height="14" rx="5" /><rect x="53" y="51" width="13" height="14" rx="5" /></g>}
        <g transform={model === "Sprinter" ? "translate(0 15) scale(1 .75)" : model === "Clerk" ? "translate(5 0) scale(.875 1.04)" : undefined}>
        <path d="M42 19V10l5-4" fill="none" stroke="#64646b" strokeWidth="2.6" strokeLinecap="round" />
        {model === "Gambler" ? <g transform="rotate(13 48 6)"><rect x="43" y="1" width="10" height="10" rx="2" fill="var(--shell)" stroke="#554725"/><path d="M45.5 3.5h.2m2.2 2.5h.2m2.2 2.5h.2" stroke="#383327" strokeWidth="1.7" strokeLinecap="round"/></g>
          : <circle cx="48" cy="5" r="3" fill="var(--shell)" />}
        {model === "Sprinter" && <g><path d="m14 36 2-15m40 14 5-13" stroke="#3c3d41" strokeWidth="4"/><rect x="5" y="15" width="65" height="6" rx="2" fill="var(--shell)"/></g>}
        <rect x="8" y="34" width="64" height="13" rx="4" fill="#45454c" />
        {model === "Sprinter" ? <path d="M10 43 20 24q2-4 8-4h24q6 0 9 4l9 18v7q0 8-9 8H20q-10 0-10-8Z" fill="var(--shell)"/> : model === "Gambler" ? <ellipse cx="40" cy="37" rx="28" ry="25" fill="var(--shell)"/> : <rect x="13" y="17" width="54" height="40" rx={model === "Clerk" ? 6 : 12} fill="var(--shell)" />}
        <path d="M15 46q2 8 12 8h26q10 0 12-8v4q-2 9-12 9H26q-10 0-11-9Z" fill="#17171b" opacity=".32" />
        <rect x="19" y="24" width="42" height="23" rx="7" fill="#22242b" />
        {model === "Clerk" && <g fill="none" stroke="#a9c5ff" strokeWidth="2"><rect x="21" y="27" width="17" height="16" rx="3"/><rect x="42" y="27" width="17" height="16" rx="3"/><path d="M38 32h4"/></g>}
        <path d="M23 29q0-2 4-2h25" stroke="white" opacity=".18" fill="none" strokeLinecap="round" />
        <g ref={eyes}><g className="bi-blink" fill="#fffef4"><rect x="29" y="30" width="5" height="10" rx="2.5" /><rect x="46" y="30" width="5" height="10" rx="2.5" /></g></g>
        <g fill="#17171b" opacity=".45"><circle cx="21" cy="50" r="1" /><rect x="49" y="49" width="8" height="1.5" rx="1" /></g>
        <path d="M21 21q2-2 7-2h18" stroke="#fff" opacity=".52" strokeWidth="1.6" fill="none" strokeLinecap="round" />
        </g>
      </g>
    </svg>
  );
}
