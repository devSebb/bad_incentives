import type { OrthographicCamera } from "three";
import type { World } from "../../lib/sim/types";

/** The single layout breakpoint: at or below this width the HUD uses the tabbed overlay (hud.module.css,
 *  `@media (max-width: 999px)`) and the camera reserves no side rails. */
export const COMPACT_MAX_WIDTH=999;
export const isCompact=(width:number)=>width<=COMPACT_MAX_WIDTH;
/** Compact game chrome in CSS px, estimated from hud.module.css (no safe-area insets; check in a browser):
 *  top    = brand at --edge 9px + 47px tall (6px padding, 33px mark, 6px padding, 2px border) = 56px.
 *  bottom = .mobileTabs at --timelineBottom 9px + 89px, 38px tall (10px padding ×2, 16px line, 2px border)
 *           = 136px; the timeline (≈78px tall) sits beneath them. Rounded up to 140px. */
export const COMPACT_TOP=56,COMPACT_BOTTOM=140;
/** Keep in step with hud.module.css: from this width up to COMPACT_MAX_WIDTH the Policy and Ledger tabs
 *  open as a left column (`width: clamp(240px, 31vw, 260px)` at `--edge` 9px); narrower phones open them
 *  full width (`@media (max-width: 599px)`). */
export const SIDE_PANEL_MIN_WIDTH=600;
export const hasSidePanel=(width:number)=>width>=SIDE_PANEL_MIN_WIDTH&&isCompact(width);
/** The open side column's right edge, in px. */
export const sidePanelRight=(width:number)=>9+Math.min(260,Math.max(240,width*.31));
/** The tracked robot card's width; mirrors `clamp(164px, 17vw, 203px)` in RobotCard.tsx. */
export const cardWidth=(width:number)=>Math.min(203,Math.max(164,width*.17));

export function cameraFrame(world:World,width:number,height:number,interactive:boolean,game:boolean) {
  const n=world.size,center=n/2,compact=isCompact(width);
  const rail=game&&!compact?Math.min(306,Math.max(248,width*.205)):0;
  // Only the compact game overlay reserves vertical chrome; the hero and /dev/world keep their framing.
  // Below ~327px tall the reserves shrink so the free band never closes (it keeps 40% of the height).
  const s=game&&compact?Math.min(1,height*.6/(COMPACT_TOP+COMPACT_BOTTOM)):0;
  const top=COMPACT_TOP*s,bottom=COMPACT_BOTTOM*s;
  const overview=Math.max(.01,Math.min((width-2*rail)/(n*1.49+1.1),(height-top-bottom)/(n*.83+2.65)));
  // Leave room for the first dispatch in front of HQ. As the shift progresses
  // players can zoom back to the overview, pan, or follow any courier.
  const pull=game?.30:0,zoom=overview*(interactive?(game||width<760?1.95:1.26):1);
  const depotX=world.warehouse.x+.5,depotZ=world.warehouse.y+.5;
  let x=interactive?n*.46*(1-pull)+depotX*pull:center,z=interactive?n*.52*(1-pull)+depotZ*pull:center;
  if(game&&hasSidePanel(width)){
    // Screen-right is (1,0,−1)/√2 in world units. Slide the focus along it until the depot sits at least
    // 24px right of the open side column at the opening zoom; the vertical framing is unchanged.
    const depotScreen=width/2+(depotX-x-(depotZ-z))/Math.SQRT2*zoom;
    const slide=Math.max(0,sidePanelRight(width)+24-depotScreen)/zoom/Math.SQRT2;
    x-=slide;z+=slide;
  }
  return {
    zoom,minZoom:overview*.82,maxZoom:overview*5.4,x,z,
    /** Screen px the focus moves up so it sits in the middle of the free band between the chrome. */
    viewOffsetY:(bottom-top)/2,
  };
}

export type CardPlacement={left:number;top:number;maxHeight:number};
/** Where the tracked robot's ID card is pinned, in canvas px, or null to keep it anchored at the robot.
 *  The tablet and landscape game (side-column widths, any orientation) pins it to the right edge, opposite
 *  the column: its right edge sits at `left` (translateX(−100%)). It starts 8px under the brand and stops
 *  above the tabs, scrolling inside if needed. 48px keeps the header and its close button on tiny screens. */
export function trackedCardPlacement(width:number,height:number,game:boolean):CardPlacement|null {
  if(!game||!hasSidePanel(width))return null;
  const top=COMPACT_TOP+8;
  return {left:width-9,top,maxHeight:Math.max(48,height-COMPACT_BOTTOM-top)};
}

/** Places the orthographic camera on its isometric pose around a focus. Shared by World's Camera and the tests. */
export function placeCamera(cam:OrthographicCamera,{n,x,z,zoom,width,height,viewOffsetY}:
  {n:number;x:number;z:number;zoom:number;width:number;height:number;viewOffsetY:number}) {
  cam.zoom=zoom;
  if(viewOffsetY)cam.setViewOffset(width,height,0,viewOffsetY,width,height);
  else cam.clearViewOffset();
  cam.position.set(x+n*1.6,n*1.48,z+n*1.6);
  cam.lookAt(x,.45,z);cam.updateProjectionMatrix();
}
