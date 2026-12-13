import { useEffect } from "react";
import Hull from "../../worlds/clean-city/street/actors/Hull";
import { RIG, type Name } from "../../worlds/clean-city/street/actors/layout";
import { LOOKS } from "../../worlds/clean-city/street/actors/looks";
import { AMBER, materials, retainStreetMaterials, sweeperParts } from "../../worlds/clean-city/street/actors/models";
import Turntable, { type ModelProps } from "./Turntable";

export default function City({ robot, look, turn, onError }: ModelProps) {
  const name = robot.name as Name;
  const spec = LOOKS[name], parts = sweeperParts(name), mats = materials();
  useEffect(() => retainStreetMaterials(), []);
  const height = Math.max(1.49, spec.antenna[1] + parts.antenna.boundingBox!.max.y);
  return (
    <Turntable radius={1.105} height={height} turn={turn} onError={onError}>
      <Hull name={name} look={look} />
      <mesh geometry={parts.visor} material={mats.visor} />
      <mesh geometry={parts.antenna} material={mats.enamel} position={spec.antenna} />
      <mesh geometry={parts.beacon} position={spec.beacon}>
        <meshBasicMaterial color={AMBER} />
      </mesh>
      <mesh geometry={parts.hopper} material={mats.enamel} position={[0, RIG.bodyTop, RIG.hopper.z]} />
      {[-1, 1].map(side => (
        <group key={side}>
          <mesh geometry={parts.eye} position={[side * RIG.eye.x, RIG.eye.y, RIG.eye.z]}>
            <meshBasicMaterial color={spec.eye} />
          </mesh>
          <mesh geometry={parts.brush} material={mats.matte} position={[side * RIG.brush.x, 0, RIG.brush.z]} />
          <mesh geometry={parts.axle} material={mats.enamel} position={[0, RIG.wheelR, side * RIG.axleZ]} />
        </group>
      ))}
    </Turntable>
  );
}
