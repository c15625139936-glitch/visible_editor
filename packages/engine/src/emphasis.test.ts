/**
 * 强调动画的求值用例（`A-03`）。
 *
 * 判据全部落到**具体数字**：正弦周期的四分之一处正好取到极值，所以 1.08 / 0.92 /
 * ±4% 宽 / 25% 透明度都不是"差不多"，而是能被算出来的定点。选四分之一周期而不是
 * 任意时刻，是为了让断言不依赖浮点比较的容差。
 */
import { describe, expect, it } from "vitest";
import type { AnimatableProperty, AnimationTrack, Element, Scene } from "@repo/schema";
import { EMPHASIS_PERIOD_MS, resolveScene } from "./resolve";

function imageElement(emphasis?: Element["emphasis"]): Element {
  return {
    id: "e1",
    type: "image",
    src: "https://example.com/a.png",
    fit: "cover",
    transform: { x: 0.2, y: 0.3, width: 0.4, height: 0.25, rotation: 0 },
    opacity: 1,
    zIndex: 0,
    locked: false,
    timing: { start: 0, duration: 4000 },
    ...(emphasis === undefined ? {} : { emphasis }),
  } as Element;
}

function sceneWith(elements: readonly Element[], animations: readonly AnimationTrack[] = []): Scene {
  return {
    id: "s1",
    name: "S1",
    duration: 5000,
    background: "#FFFFFF",
    elements: [...elements],
    audio: [],
    animations: [...animations],
  } as Scene;
}

function propsAt(scene: Scene, t: number): Partial<Record<AnimatableProperty, number>> {
  const snapshot = resolveScene(scene, t);
  return snapshot.elements[0]?.props ?? {};
}

describe("A-03 强调：脉冲", () => {
  it("t=0 在原位，1/4 周期放大 8%，3/4 周期缩 8%", () => {
    const scene = sceneWith([imageElement("pulse")]);
    const quarter = EMPHASIS_PERIOD_MS.pulse / 4;

    expect(propsAt(scene, 0).scale).toBeCloseTo(1, 10);
    expect(propsAt(scene, quarter).scale).toBeCloseTo(1.08, 10);
    expect(propsAt(scene, quarter * 2).scale).toBeCloseTo(1, 10);
    expect(propsAt(scene, quarter * 3).scale).toBeCloseTo(0.92, 10);
  });

  it("没有强调时 scale 不出现在覆盖表里（不制造无意义的键）", () => {
    const scene = sceneWith([imageElement()]);
    expect(propsAt(scene, 175).scale).toBeUndefined();
  });
});

describe("A-03 强调：抖动 / 漂浮", () => {
  it("抖动横移 = 自身宽度 4%，1/4 周期向右、3/4 周期向左", () => {
    const scene = sceneWith([imageElement("shake")]);
    const quarter = EMPHASIS_PERIOD_MS.shake / 4;
    const baseX = 0.2;
    const width = 0.4;

    expect(propsAt(scene, 0).x).toBeCloseTo(baseX, 10);
    expect(propsAt(scene, quarter).x).toBeCloseTo(baseX + width * 0.04, 10);
    expect(propsAt(scene, quarter * 3).x).toBeCloseTo(baseX - width * 0.04, 10);
  });

  it("漂浮纵移 = 自身高度 5%，1/4 周期向下、3/4 周期向上（正弦相位从 0 起）", () => {
    const scene = sceneWith([imageElement("float")]);
    const quarter = EMPHASIS_PERIOD_MS.float / 4;
    const baseY = 0.3;
    const height = 0.25;

    expect(propsAt(scene, quarter).y).toBeCloseTo(baseY + height * 0.05, 10);
    expect(propsAt(scene, quarter * 3).y).toBeCloseTo(baseY - height * 0.05, 10);
  });
});

describe("A-03 强调：闪烁", () => {
  it("t=0 完全不透明，半周期压到 25%，整周期回到 100%（不闪到全黑）", () => {
    const scene = sceneWith([imageElement("blink")]);
    const period = EMPHASIS_PERIOD_MS.blink;

    expect(propsAt(scene, 0).opacity).toBeCloseTo(1, 10);
    expect(propsAt(scene, period / 4).opacity).toBeCloseTo(0.625, 10);
    expect(propsAt(scene, period / 2).opacity).toBeCloseTo(0.25, 10);
    expect(propsAt(scene, period).opacity).toBeCloseTo(1, 10);
  });
});

describe("A-03 强调与关键帧轨叠加（不是互相顶掉）", () => {
  it("淡入轨与闪烁共存：t=225 处 0.375 × 0.625 = 0.234375", () => {
    const track: AnimationTrack = {
      targetId: "e1",
      property: "opacity",
      keyframes: [
        { t: 0, value: 0, easing: "linear" },
        { t: 600, value: 1, easing: "linear" },
      ],
    };
    const scene = sceneWith([imageElement("blink")], [track]);
    // 0.375 来自关键帧插值，0.625 来自闪烁调制；两者相乘才是这一帧真正的不透明度
    expect(propsAt(scene, 225).opacity).toBeCloseTo(0.234375, 10);
  });

  it("脉冲与放大入场共存：轨给 1.4，强调再乘 1.08 = 1.512", () => {
    const track: AnimationTrack = {
      targetId: "e1",
      property: "scale",
      keyframes: [
        { t: 0, value: 1.4, easing: "linear" },
        { t: 2000, value: 1.4, easing: "linear" },
      ],
    };
    const scene = sceneWith([imageElement("pulse")], [track]);
    expect(propsAt(scene, EMPHASIS_PERIOD_MS.pulse / 4).scale).toBeCloseTo(1.512, 10);
  });
});

describe("A-03 强调：边界", () => {
  it("场景区间之外一律不可见、不给覆盖表（与静态元素同一口径）", () => {
    const scene = sceneWith([imageElement("pulse")]);
    const outside = resolveScene(scene, 9999).elements[0];
    expect(outside?.visible).toBe(false);
    expect(outside?.props).toEqual({});
  });

  it("元素起点之前的时刻按 t<0 处理：不调制（避免相位倒转）", () => {
    const late = { ...imageElement("pulse"), timing: { start: 1000, duration: 2000 } } as Element;
    const scene = sceneWith([late]);
    const atStart = resolveScene(scene, 1000).elements[0];
    expect(atStart?.props.scale).toBeCloseTo(1, 10);
  });
});
