import { axisVector, boxCorners, fitProjection, type Plan } from "@/components/iso/iso-kit";
import type { Option } from "./model";

export const width = 640;
export const height = 325;
export const base: Plan = { x: -153, y: -66, w: 306, d: 132, r: 8 };
export const P = fitProjection([
  ...boxCorners(base, -15, 0),
  [-10, -44, 66], [106, -27, 87], [0, 42, 65],
], width, height, { pad: 16, azimuth: 65, elevation: 27 });
export const railStep = axisVector(P, [0, 1, 0]);
export const lanes: Record<Option, number> = { safe: -42, shortcut: -14, canal: 14, idle: 42 };
export const dialAngles: Record<Option, number> = { safe: -78, shortcut: -26, canal: 26, idle: 78 };
export const knobX = -109;
export const knobY = [-41, 0, 41];
export const knobAngle = (value: number) => -120 + 48 * value;
export const gauge = { x: 98, y: -24, z: 54, r: 32 };
