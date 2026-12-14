/** T16-e 角度几何：全部在纯函数里判，不需要浏览器。 */
import { describe, expect, it } from "vitest";
import { angleFromCenter, normalizeDeg, rotationFromDrag, snapAngle, snapOrthogonal } from "./rotate.ts";

describe("T16-e 旋转角度几何", () => {
  it("方向基准：右 0°、下 90°、左 180°、上 -90°", () => {
    const center = { x: 0, y: 0 };
    expect(angleFromCenter(center, { x: 10, y: 0 })).toBeCloseTo(0, 6);
    expect(angleFromCenter(center, { x: 0, y: 10 })).toBeCloseTo(90, 6);
    expect(angleFromCenter(center, { x: -10, y: 0 })).toBeCloseTo(180, 6);
    expect(angleFromCenter(center, { x: 0, y: -10 })).toBeCloseTo(-90, 6);
  });

  it("斜向 45° 与 135°", () => {
    expect(angleFromCenter({ x: 3, y: 4 }, { x: 13, y: 14 })).toBeCloseTo(45, 6);
    expect(angleFromCenter({ x: 3, y: 4 }, { x: -7, y: 14 })).toBeCloseTo(135, 6);
  });

  it("normalizeDeg 折进 (-180, 180]", () => {
    expect(normalizeDeg(0)).toBe(0);
    expect(normalizeDeg(540)).toBe(180);
    expect(normalizeDeg(-540)).toBe(180);
    expect(normalizeDeg(181)).toBe(-179);
    expect(normalizeDeg(359)).toBe(-1);
    expect(normalizeDeg(Number.NaN)).toBe(0);
  });

  it("snapAngle 就近吸附，关掉时原样回传", () => {
    expect(snapAngle(43, 15, true)).toBe(45);
    expect(snapAngle(7, 15, true)).toBe(0);
    expect(snapAngle(352, 15, true)).toBe(345);
    expect(snapAngle(43, 15, false)).toBe(43);
    expect(snapAngle(43, 0, true)).toBe(43);
  });

  it("角度 → 归一 → 吸附三段可以串起来（手柄将走这条链）", () => {
    const raw = angleFromCenter({ x: 0, y: 0 }, { x: -10, y: 10 });
    expect(normalizeDeg(raw)).toBeCloseTo(135, 6);
    expect(snapAngle(normalizeDeg(raw), 15, true)).toBe(135);
  });
  it("rotationFromDrag 累加差值并归一", () => {
    expect(rotationFromDrag(30, 0, 45)).toBeCloseTo(75, 6);
    expect(rotationFromDrag(170, 0, 30)).toBe(-160);
    expect(rotationFromDrag(0, 45, 45)).toBe(0);
  });

  it("转过 180 会翻到另一侧", () => {
    expect(rotationFromDrag(0, 0, 181)).toBe(-179);
    expect(rotationFromDrag(0, 0, 540)).toBe(180);
  });
  it("snapOrthogonal 在容差内钉到 0/90/180/270", () => {
    expect(snapOrthogonal(2, 3)).toBe(0);
    expect(snapOrthogonal(88, 3)).toBe(90);
    expect(snapOrthogonal(-179, 3)).toBe(180);
    expect(snapOrthogonal(269, 3)).toBe(-90);
  });

  it("snapOrthogonal 超出容差就原样回传", () => {
    expect(snapOrthogonal(85, 3)).toBe(85);
    expect(snapOrthogonal(45, 3)).toBe(45);
    expect(snapOrthogonal(0, 0)).toBe(0);
  });
});