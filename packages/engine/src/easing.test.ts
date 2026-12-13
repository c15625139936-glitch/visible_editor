import { describe, expect, it } from "vitest";
import { Easing } from "@repo/schema";
import type { EasingName } from "./easing";
import { EASINGS, clampProgress, ease } from "./easing";
import { sampleKeyframes } from "./resolve";

const NAMES = Easing.options as readonly EasingName[];
const MONOTONE: EasingName[] = ["linear", "easeIn", "easeOut", "easeInOut"];

describe("easing 曲线", () => {
  it("schema 的五条枚举全部有实现", () => {
    expect(NAMES.length).toBe(5);
    for (const name of NAMES) expect(typeof EASINGS[name]).toBe("function");
  });

  it("端点严格固定：f(0)=0、f(1)=1，越界夹平", () => {
    for (const name of NAMES) {
      expect(ease(name, 0)).toBe(0);
      expect(ease(name, 1)).toBe(1);
      expect(ease(name, -0.5)).toBe(0);
      expect(ease(name, 1.5)).toBe(1);
    }
    expect(clampProgress(Number.NaN)).toBe(0);
  });

  it("四条非回弹曲线单调不减且落在 [0,1]", () => {
    for (const name of MONOTONE) {
      let prev = -1;
      for (let i = 0; i <= 100; i += 1) {
        const v = ease(name, i / 100);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
        expect(v).toBeGreaterThanOrEqual(prev);
        prev = v;
      }
    }
  });

  it("easeInOut 关于 0.5 点对称", () => {
    expect(ease("easeInOut", 0.5)).toBeCloseTo(0.5, 12);
    for (let i = 1; i < 10; i += 1) {
      const u = i / 10;
      expect(ease("easeInOut", u) + ease("easeInOut", 1 - u)).toBeCloseTo(1, 12);
    }
  });

  it("easeIn 起步慢、easeOut 起步快", () => {
    expect(ease("easeIn", 0.2)).toBeLessThan(0.2);
    expect(ease("easeOut", 0.2)).toBeGreaterThan(0.2);
    expect(ease("linear", 0.2)).toBeCloseTo(0.2, 12);
  });

  it("spring 中段回弹超过 1，末点仍收敛到 1", () => {
    let peak = 0;
    for (let i = 1; i < 100; i += 1) peak = Math.max(peak, ease("spring", i / 100));
    expect(peak).toBeGreaterThan(1.15);
    expect(ease("spring", 1)).toBe(1);
  });
});

describe("sampleKeyframes", () => {
  const frames = [
    { t: 0, value: 0.1, easing: "linear" as const },
    { t: 1000, value: 0.5, easing: "linear" as const },
  ];

  it("首末帧外夹平，不外插", () => {
    expect(sampleKeyframes(frames, -500)).toBe(0.1);
    expect(sampleKeyframes(frames, 2000)).toBe(0.5);
  });

  it("区间内按左端帧的 easing 插值", () => {
    expect(sampleKeyframes(frames, 0)).toBe(0.1);
    expect(sampleKeyframes(frames, 1000)).toBe(0.5);
    expect(sampleKeyframes(frames, 500)).toBeCloseTo(0.3, 12);
    const eased = [
      { t: 0, value: 0, easing: "easeOut" as const },
      { t: 1000, value: 1, easing: "linear" as const },
    ];
    expect(sampleKeyframes(eased, 200)).toBeCloseTo(ease("easeOut", 0.2), 12);
  });

  it("多段时一段一个 easing", () => {
    const three = [
      { t: 0, value: 0, easing: "easeIn" as const },
      { t: 100, value: 1, easing: "easeOut" as const },
      { t: 200, value: 0, easing: "linear" as const },
    ];
    expect(sampleKeyframes(three, 50)).toBeCloseTo(ease("easeIn", 0.5), 12);
    expect(sampleKeyframes(three, 150)).toBeCloseTo(1 - ease("easeOut", 0.5), 12);
  });

  it("空轨返回 null", () => {
    expect(sampleKeyframes([], 0)).toBeNull();
  });
});
