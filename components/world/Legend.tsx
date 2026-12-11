import { palette as p } from "@/lib/design";
import { districtTone, glyphs, type Glyph } from "./signals";

export function GlyphIcon({ kind, size=13 }:{kind:Glyph;size?:number}) {
  return <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={glyphs[kind].d}/></svg>;
}

export function Legend({className}:{className?:string}) {
  const swatches=[
    ["Near district",districtTone.near],["Hill district",districtTone.hill],
    ["Construction shortcut","repeating-linear-gradient(135deg,#f2e3cf 0 3px,#ed9e50 3px 6px)"],
    ["Canal",p.canal],["Charger",p.charger],
  ];
  const row={display:"inline-flex",alignItems:"center",gap:5,whiteSpace:"nowrap"} as const;
  return <aside className={className} aria-label="City map legend" style={{boxSizing:"border-box",width:"fit-content",maxWidth:285,
    padding:"9px 12px",border:`1px solid ${p.line}`,borderRadius:8,color:"#45464a",background:"#fffefaef",
    font:"10px/1.45 var(--font-geist-mono, ui-monospace), monospace",boxShadow:"0 3px 10px #23232008"}}>
    <div style={{display:"flex",flexWrap:"wrap",gap:"4px 10px"}}>
      {swatches.map(([label,color])=><span key={label} style={row}><i aria-hidden="true" style={{width:9,height:9,
        border:"1px solid #17171b18",borderRadius:2,background:color}}/>{label}</span>)}
    </div>
    <div style={{display:"flex",flexWrap:"wrap",gap:"4px 10px",marginTop:6,paddingTop:6,borderTop:`1px solid ${p.line}`}}>
      {(Object.keys(glyphs) as Glyph[]).map(kind=><span key={kind} style={row}><GlyphIcon kind={kind}/>{glyphs[kind].label}</span>)}
    </div>
    <div style={{marginTop:5,color:p.inkMid}}>House ×N: orders waiting. <span style={{color:"#ad302c"}}>Red: overdue.</span></div>
  </aside>;
}
export default Legend;
