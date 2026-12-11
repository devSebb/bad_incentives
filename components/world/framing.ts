import type { World } from "../../lib/sim/types";

export function cameraFrame(world:World,width:number,height:number,interactive:boolean,game:boolean) {
  const n=world.size,center=n/2;
  const rail=game&&width>=1000?Math.min(306,Math.max(248,width*.205)):0;
  const overview=Math.min((width-2*rail)/(n*1.49+1.1),height/(n*.83+2.65));
  // Leave room for the first dispatch in front of HQ. As the shift progresses
  // players can zoom back to the overview, pan, or follow any courier.
  const pull=game?.30:0;
  return {
    zoom:overview*(interactive?(game||width<760?1.95:1.26):1),
    minZoom:overview*.82,maxZoom:overview*5.4,
    x:interactive?n*.46*(1-pull)+(world.warehouse.x+.5)*pull:center,
    z:interactive?n*.52*(1-pull)+(world.warehouse.y+.5)*pull:center,
  };
}
