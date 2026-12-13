import type { Pin } from "../../../lib/garage";

export function Lock() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M4.5 7V5a3.5 3.5 0 0 1 7 0v2" />
      <rect x="2.5" y="7" width="11" height="7.5" rx="1.6" />
      <path d="M8 10v1.5" strokeLinecap="round" />
    </svg>
  );
}

export function PinMark({ id }: { id: Pin }) {
  return (
    <svg width="24" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      {id === "none" ? <path d="M6 12h12" /> : id === "inspector" ? (
        <>
          <circle cx="10" cy="10" r="6.5" />
          <path d="M7 10a3 3 0 0 1 3-3m5 8 5 5" strokeWidth="2.4" />
        </>
      ) : (
        <g fill="currentColor" strokeWidth="1">
          {[1, -1].map(dir => (
            <g key={dir} transform={`translate(12 0) scale(${dir} 1)`}>
              <path d="M-2 21Q10 17 7 7" fill="none" />
              <path d="M7 9Q3 8 4 3Q8 5 7 9M8 13Q8 9 11 8Q11 12 8 13M6 17Q8 14 11 15Q9 18 6 17M6 16Q3 15 4 11Q7 13 6 16M3 19Q0 18 1 15Q4 16 3 19" />
            </g>
          ))}
        </g>
      )}
    </svg>
  );
}

export function Medal({ earned }: { earned: boolean }) {
  return (
    <svg width="34" height="42" viewBox="0 0 34 42" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" aria-hidden="true">
      <path d="m9 24-5 15 6-3 3 4 4-13 4 13 3-4 6 3-5-15" fill={earned ? "#235c54" : "none"} />
      <circle cx="17" cy="16" r="14" fill={earned ? "#eac277" : "var(--background)"} />
      <circle cx="17" cy="16" r="11" strokeDasharray="1 2" />
      {earned ? <path d="m17 8 2 5 5 .6-4 3.7 1 5-4-2.5-4 2.5 1-5-4-3.7 5-.6Z" fill="currentColor" /> : (
        <>
          <path d="M14 15v-2a3 3 0 0 1 6 0v2" />
          <rect x="12" y="15" width="10" height="7" rx="1.5" />
        </>
      )}
    </svg>
  );
}
