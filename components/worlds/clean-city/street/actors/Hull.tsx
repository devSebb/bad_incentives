import type { Look } from "../../../../../lib/garage";
import { Lapel, useShell } from "../../../../world/Livery";
import type { Name } from "./layout";
import { materials, sweeperShell } from "./models";

export default function Hull({ name, look }: { name: Name; look: Look }) {
  const body = useShell(sweeperShell, name, look.paint);
  return <>
    <mesh geometry={body} material={materials().enamel} castShadow receiveShadow />
    <Lapel pin={look.pin} position={[.512, .901, .393]} radius={.155} />
  </>;
}
