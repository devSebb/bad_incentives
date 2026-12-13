import { useEffect, useMemo, type ReactNode } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as T from "three";
import type { PreviewProps } from "./RobotPreview";

export type ModelProps = PreviewProps & { turn: number; onError: () => void };
type StageProps = Pick<ModelProps, "turn" | "onError"> & { radius: number; height: number; children: ReactNode };

// A printed dial and soft contact shadow on a single surface. No shadow-map passes.
function dial() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  ctx.translate(256, 256);
  ctx.fillStyle = "#f7f6f1";
  ctx.fillRect(-256, -256, 512, 512);
  const shadow = ctx.createRadialGradient(0, 0, 8, 0, 0, 224);
  shadow.addColorStop(0, "#272f32a6");
  shadow.addColorStop(.58, "#272f324d");
  shadow.addColorStop(.83, "#272f320b");
  shadow.addColorStop(1, "#272f3200");
  ctx.fillStyle = shadow;
  ctx.fillRect(-256, -256, 512, 512);
  ctx.strokeStyle = "#bbb9ae";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(0, 0, 226, 0, Math.PI * 2);
  ctx.stroke();
  for (let i = 0; i < 72; i++) {
    ctx.fillStyle = i % 9 ? "#b6b4aa" : "#44453f";
    ctx.fillRect(-1, -249, i % 9 ? 2 : 4, i % 9 ? 9 : 21);
    ctx.rotate(Math.PI / 36);
  }
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function Plinth() {
  const map = useMemo(() => dial(), []);
  useEffect(() => () => map.dispose(), [map]);
  return <>
    <mesh position-y={-.078}>
      <cylinderGeometry args={[.972, .954, .046, 96]} />
      <meshLambertMaterial color="#868681" />
    </mesh>
    <mesh position-y={-.036}>
      <cylinderGeometry args={[1, 1, .068, 96]} />
      <meshLambertMaterial color="#e6e4db" />
    </mesh>
    <mesh rotation-x={-Math.PI / 2}>
      <circleGeometry args={[1, 96]} />
      <meshBasicMaterial map={map} />
    </mesh>
  </>;
}

const pitch = .38;
function Display({ radius, height, turn, onError, children }: StageProps) {
  const gl = useThree(state => state.gl);
  // Envelope of the rotating mast and base. Keep the zoom fixed when trying on a fitting.
  const top = height * Math.cos(pitch) + radius * .18;
  const bottom = -radius * (Math.sin(pitch) + .11);
  useFrame(({ camera, size }) => {
    const zoom = Math.min(size.width * .43 / radius, size.height * .92 / (top - bottom));
    if (camera.zoom === zoom) return;
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
  });
  useEffect(() => {
    const canvas = gl.domElement;
    canvas.addEventListener("webglcontextlost", onError);
    return () => canvas.removeEventListener("webglcontextlost", onError);
  }, [gl, onError]);
  return (
    <group position-y={-(top + bottom) / (2 * Math.cos(pitch))} rotation-y={-.63 + turn * Math.PI / 4}>
      <group scale={radius}><Plinth /></group>
      {children}
    </group>
  );
}

export default function Turntable(props: StageProps) {
  // Discrete turns only, including under reduced motion. No ticker, animation or game state.
  return (
    <Canvas flat orthographic frameloop="demand" dpr={[1, 2]}
      gl={{ antialias: true, alpha: true, powerPreference: "low-power" }}
      camera={{ position: [0, 10 * Math.sin(pitch), 10 * Math.cos(pitch)], near: .1, far: 30 }}>
      <hemisphereLight args={["#ffffff", "#e0ded9", 1.49]} />
      <directionalLight position={[-4, 7, 6]} intensity={1.68} />
      <directionalLight position={[5, 3, -5]} color="#e4efff" intensity={1.03} />
      <Display {...props} />
    </Canvas>
  );
}
