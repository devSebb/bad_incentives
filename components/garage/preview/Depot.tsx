import { useEffect } from "react";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import Courier, { retainCourierMaterials, specs } from "../../world/Courier";
import Turntable, { type ModelProps } from "./Turntable";

// Parked, fully charged counterpart to the live Battery gauge; no simulated state in the bay.
const tray = new RoundedBoxGeometry(.51, .037, .098, 1, .013);
const pip = new RoundedBoxGeometry(.076, .021, .065, 1, .008);
const mount = { sprinter: [0, .654, -.525], clerk: [0, .913, -.16], gambler: [0, .783, -.077] } as const;

export default function Depot({ robot: { model }, look, turn, onError }: ModelProps) {
  useEffect(() => retainCourierMaterials(), []);
  if (model === "sweeper") throw new Error("Expected a Depot model");
  return (
    <Turntable radius={.755} height={specs[model].mastY + (model === "sprinter" ? .305 : .352)}
      turn={turn} onError={onError}>
      <Courier model={model} look={look} />
      <group position={mount[model]} rotation-x={-.20}>
        <mesh geometry={tray}><meshLambertMaterial color="#37423f" /></mesh>
        {[-2, -1, 0, 1, 2].map(i => (
          <mesh key={i} geometry={pip} position={[i * .095, .023, 0]}>
            <meshBasicMaterial color="#67d99a" />
          </mesh>
        ))}
      </group>
    </Turntable>
  );
}
