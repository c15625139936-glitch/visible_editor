import type { AnimatableProperty, Canvas } from "@repo/schema";
import { describe, expect, it } from "vitest";
import { toAnimatedRect, toPixelRect } from "./geometry";

const canvas: Canvas = { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 };
const transform = { x: 0.25, y: 0.5, width: 0.5, height: 0.25, rotation: 0 };

function rect(props: Partial<Record<AnimatableProperty, number>>) {
  return toAnimatedRect(transform, canvas, props);
}

describe("toAnimatedRect（W1/T53：动画覆盖合并进几何）", () => {
  it("props 为空时与 toPixelRect 逐字段相等（默认不改变任何东西）", () => {
    expect(rect({})).toEqual(toPixelRect(transform, canvas));
    // 480 / 540 / 960 / 480：height 也乘画布宽
    expect(rect({})).toEqual({ left: 480, top: 540, width: 960, height: 480, rotation: 0 });
  });

  it("x / y 覆盖：直接换位置，尺寸不动", () => {
    expect(rect({ x: 0, y: 0 })).toEqual({ left: 0, top: 0, width: 960, height: 480, rotation: 0 });
  });

  it("width / height / rotation 各自覆盖", () => {
    expect(rect({ width: 0.1 })).toMatchObject({ width: 192, height: 480 });
    expect(rect({ height: 0.1 })).toMatchObject({ width: 960, height: 192 });
    expect(rect({ rotation: 45 })).toMatchObject({ rotation: 45, width: 960 });
  });

  it("scale 绕中心缩放：中心不动，宽高等比乘", () => {
    const scaled = rect({ scale: 0.5 });
    expect(scaled.width).toBe(480);
    expect(scaled.height).toBe(240);
    // 原中心 (480+480, 540+240) = (960, 780)；缩放后左上角应回到中心外半格
    expect(scaled.left + scaled.width / 2).toBeCloseTo(960, 6);
    expect(scaled.top + scaled.height / 2).toBeCloseTo(780, 6);
    expect(scaled.left).toBeCloseTo(720, 6);
    expect(scaled.top).toBeCloseTo(660, 6);
  });

  it("scale 非法（0 / 负数 / NaN）当作 1：不许把元素缩没", () => {
    for (const bad of [0, -2, Number.NaN]) {
      expect(rect({ scale: bad })).toEqual(toPixelRect(transform, canvas));
    }
  });

  it("几何与 scale 同时给：先几何再缩放", () => {
    const both = rect({ x: 0, width: 0.25, scale: 2 });
    // 宽 0.25×1920=480，乘 2 = 960；left 0 + (480-960)/2 = -240
    expect(both).toEqual({ left: -240, top: 540 + (480 - 960) / 2, width: 960, height: 960, rotation: 0 });
  });
});
