import { palette } from "@/lib/design";

// A small printed architectural model while the live simulation isn't mounted.
const point = (x: number, y: number, h = 0) => `${(x - y) * 28},${(x + y) * 14 - h}`;
const quad = (x: number, y: number, w: number, d: number, h = 0) =>
  [point(x,y,h), point(x+w,y,h), point(x+w,y+d,h), point(x,y+d,h)].join(" ");

function Block({ x, y, w, d, h, z = 0, tones = ["#faf9f5", "#d9d7ce", "#c9c7bd"] }: {
  x: number; y: number; w: number; d: number; h: number; z?: number; tones?: string[];
}) {
  return <g stroke="#85837a" strokeOpacity=".26" strokeWidth=".65" strokeLinejoin="round">
    <polygon points={[point(x,y+d,z),point(x+w,y+d,z),point(x+w,y+d,h+z),point(x,y+d,h+z)].join(" ")} fill={tones[1]} />
    <polygon points={[point(x+w,y,z),point(x+w,y+d,z),point(x+w,y+d,h+z),point(x+w,y,h+z)].join(" ")} fill={tones[2]} />
    <polygon points={quad(x,y,w,d,h+z)} fill={tones[0]} />
  </g>;
}

function Building({ x, y, wide = false }: { x: number; y: number; wide?: boolean }) {
  const w = wide ? 3.4 : 1.8, d = wide ? 2.5 : 1.6, h = wide ? 42 : 31;
  return <g>
    <Block x={x-.13} y={y-.13} w={w+.26} d={d+.26} h={4}/>
    <Block x={x} y={y} w={w} d={d} z={4} h={h}/>
    <Block x={x-.07} y={y-.07} w={w+.14} d={d+.14} z={h+4} h={4}/>
    <Block x={x+.28} y={y+.2} w={.65} d={.4} z={h+8} h={5}/>
    <g transform={`translate(${point(x+.18,y+d+.01,h)}) matrix(1 .5 0 1 0 0)`}>
      {wide ? <>
        <text x="0" y="8" fill="#555650" fontFamily="monospace" fontWeight="bold" fontSize="8">DEPOT · 01</text>
        <rect x="1" y="15" width="55" height="22" fill="#a5a49b"/>
        {[18,22,26,30,34].map(n=><path key={n} d={`M1 ${n}h55`} stroke="#cbc9c0" />)}
      </> : <><rect x="1" y="8" width="13" height="11" fill="#a4aeae"/><rect x="22" y="9" width="13" height="19" fill="#b3b0a6"/></>}
    </g>
  </g>;
}

function Courier({ x, y, color, i }: { x: number; y: number; color: string; i: number }) {
  return <g transform={`translate(${point(x,y)})`}>
    <g className={i % 2 ? "bi-route-b" : "bi-route-a"} style={{ animationDelay: `${i * -1.8}s` }}>
      <ellipse rx="13" ry="5" cy="1" fill="#44413a" opacity=".12"/>
      <rect x="-9" y="-5" width="6" height="7" rx="2.5" fill="#35363a"/><rect x="6" y="-4" width="6" height="6" rx="2.5" fill="#35363a"/>
      <rect x="-12" y="-16" width="24" height="16" rx="5" fill={color}/>
      <path d="M-10-14q2-2 5-2h11" stroke="white" fill="none" opacity=".65"/>
      <rect x="-3" y="-12" width="14" height="8" rx="3" fill="#282a2e"/><path d="M1-9v2m6-2v2" stroke="#fffff8" strokeWidth="1.6" strokeLinecap="round"/>
      <path d="M-4-16v-5" stroke="#676761" strokeWidth="1.6"/><circle cx="-4" cy="-21" r="1.8" fill={color}/>
    </g>
  </g>;
}

export default function Depot() {
  const items = [
    { x: 1, y: .8, el: <Building x={1} y={.8} wide /> },
    { x: 8.8, y: .6, el: <Building x={8.8} y={.6}/> },
    { x: 9.4, y: 3.3, el: <Building x={9.4} y={3.3}/> },
    { x: .6, y: 6.7, el: <Building x={.6} y={6.7}/> },
    ...[[3.7,6.8],[4.6,6.8],[4.4,7.6]].map(([x,y])=>({x,y,el:<Block x={x} y={y} w={.7} d={.68} h={10} tones={["#e4cfac","#c9ac82","#b4966e"]}/> })),
    ...[[3.5,4.65],[7.4,4.85],[10.8,5.6],[5.7,2.4],[5.5,6.2],[2.1,4.6],[8.9,7.2],[5.6,.7]].map(([x,y],i)=>({x,y,el:<Courier x={x} y={y} i={i} color={[palette.sprinter,palette.clerk,palette.gambler][i%3]}/> })),
  ];
  return <div className="bi-depot" aria-hidden="true"><svg viewBox="-275 -22 640 365" preserveAspectRatio="xMidYMid meet">
    <Block x={0} y={0} w={12} d={9} h={7} z={-7} tones={["#efeee8","#d9d6cd","#cfccc3"]}/>
    <polygon points={quad(0,4.3,12,1.45)} fill="#dbd9d1"/><polygon points={quad(5.1,0,1.4,9)} fill="#dbd9d1"/>
    <polygon points={quad(7.2,0,1.05,9)} fill="#c3dce3"/>
    {[.6,1.8,3.1,8,9.7,10.8].map((x)=><polygon key={x} points={quad(x,4.99,.53,.05)} fill="#f9f8f2"/>)}
    <Block x={6.85} y={4.31} w={1.8} d={1.42} h={4}/><Block x={6.85} y={4.3} w={1.8} d={.08} z={4} h={3}/>
    {items.sort((a,b)=>(a.x+a.y)-(b.x+b.y)).map(({el},i)=><g key={i}>{el}</g>)}
  </svg></div>;
}
