/**
 * T53（PRD A-01 数值类 8 预设）的计划器用例。
 *
 * 只测纯函数：预设展开成什么关键帧、时长怎么夹、换预设时删哪些轨。
 * 「点了按钮真的落库」在 element-entrance.test.tsx 里走 jsdom。
 */
import { describe, expect, it } from "vitest";
import { createElement } from "@repo/element-spec";
import type { AnimationTrack, Element } from "@repo/schema";
import {
  ENTRANCE_DEFAULT_MS,
  ENTRANCE_MIN_MS,
  ENTRANCE_OWNED_PROPERTIES,
  ENTRANCE_PRESETS,
  EXIT_PRESETS,
  entranceDuration,
  planClearEntranceCommands,
  planEntrance,
  planEntranceCommands,
  planExit,
  planExitCommands,
  type EntranceScene,
} from "./entrance-animation.ts";

function makeElement(overrides: { duration?: number } = {}): Element {
  return createElement(
    "text",
    {
      text: "入场",
      style: { fontSize: 32, align: "left" },
      transform: { x: 0.2, y: 0.3, width: 0.4, height: 0.12, rotation: 0 },
      timing: { start: 0, duration: overrides.duration ?? 3000 },
    },
    { id: "el1" },
  );
}

function scene(animations: readonly AnimationTrack[] = []): EntranceScene {
  return { id: "s1", animations };
}

function trackOf(property: string, animations: readonly AnimationTrack[]): AnimationTrack | undefined {
  return animations.find((track) => track.property === property);
}

describe("T53 入场预设：展开成关键帧", () => {
  it("10 个预设齐、id 不重、每个都有中文名与说明", () => {
    expect(ENTRANCE_PRESETS).toHaveLength(10);
    expect(new Set(ENTRANCE_PRESETS.map((preset) => preset.id)).size).toBe(10);
    for (const preset of ENTRANCE_PRESETS) {
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.hint.length).toBeGreaterThan(0);
    }
  });

  it("淡入：opacity 0 → 元素自身透明度，600ms，easeOut", () => {
    const [fade] = planEntrance("fade", makeElement());
    expect(fade?.property).toBe("opacity");
    expect(fade?.keyframes).toEqual([
      { t: 0, value: 0, easing: "easeOut" },
      { t: ENTRANCE_DEFAULT_MS, value: 1, easing: "easeOut" },
    ]);
  });

  it("上滑：y 从自身高度 1.2 倍以下回到原位，t=600", () => {
    const element = makeElement();
    const [slide] = planEntrance("slide-up", element);
    const [first, second] = slide!.keyframes;
    // 0.3 + 0.12×1.2 = 0.444（浮点别用 toEqual 卡字面量：0.3+0.144 = 0.44400000000000006）
    expect(first?.t).toBe(0);
    expect(first?.easing).toBe("easeOut");
    expect(first?.value).toBeCloseTo(0.444, 12);
    expect(second).toEqual({ t: 600, value: 0.3, easing: "easeOut" });
  });

  it("下滑 / 左滑 / 右滑 的起点方向各自相反", () => {
    const element = makeElement();
    expect(planEntrance("slide-down", element)[0]!.keyframes[0]!.value).toBeCloseTo(0.3 - 0.144, 10);
    expect(planEntrance("slide-left", element)[0]!.keyframes[0]!.value).toBeCloseTo(0.2 + 0.48, 10);
    expect(planEntrance("slide-right", element)[0]!.keyframes[0]!.value).toBeCloseTo(0.2 - 0.48, 10);
  });

  it("放大 0.6 → 1、缩小 1.4 → 1、旋转 -90 → 0（都落在 scale / rotation 上）", () => {
    const element = makeElement();
    expect(planEntrance("zoom-in", element)[0]).toMatchObject({
      property: "scale",
      keyframes: [
        { t: 0, value: 0.6 },
        { t: 600, value: 1 },
      ],
    });
    expect(planEntrance("zoom-out", element)[0]!.keyframes[0]!.value).toBe(1.4);
    expect(planEntrance("spin", element)[0]).toMatchObject({
      property: "rotation",
      keyframes: [
        { t: 0, value: -90 },
        { t: 600, value: 0 },
      ],
    });
  });

  it("擦除：wipe 0 → 1，时长同样受夹取", () => {
    expect(planEntrance("wipe", makeElement())[0]).toEqual({
      property: "wipe",
      keyframes: [
        { t: 0, value: 0, easing: "easeOut" },
        { t: 600, value: 1, easing: "easeOut" },
      ],
    });
  });

  it("打字机：文字元素写 reveal 0 → 1；非文字元素返回空（没有字可打）", () => {
    expect(planEntrance("typewriter", makeElement())[0]?.property).toBe("reveal");
    const image = createElement(
      "image",
      {
        src: "https://example.com/a.png",
        transform: { x: 0.1, y: 0.1, width: 0.5, height: 0.5, rotation: 0 },
      },
      { id: "img1" },
    );
    expect(planEntrance("typewriter", image)).toEqual([]);
  });

  it("元素自己在场时长比 600 短时，动画被夹到元素时长（否则永远演不完）", () => {
    const short = makeElement({ duration: 300 });
    expect(entranceDuration(short)).toBe(300);
    expect(planEntrance("fade", short)[0]!.keyframes[1]!.t).toBe(300);
  });

  it("元素时长比 120 还短时用元素时长，不加地板（加了就会超出元素在场区间）", () => {
    const tiny = makeElement({ duration: 80 });
    expect(entranceDuration(tiny)).toBe(80);
    expect(entranceDuration(tiny, 600)).toBe(80);
    expect(ENTRANCE_MIN_MS).toBe(120);
  });
});

describe("T53 入场预设：落库命令", () => {
  it("空文档：只 add，不 remove（删不存在的轨会 NOT_FOUND，整批失败）", () => {
    const commands = planEntranceCommands("fade", makeElement(), scene());
    expect(commands.map((command) => command.kind)).toEqual(["animation.add"]);
  });

  it("换预设：先删上一刀写的轨，再 add 新轨，一次提交", () => {
    const element = makeElement();
    const existing: AnimationTrack = {
      targetId: "el1",
      property: "opacity",
      keyframes: [
        { t: 0, value: 0, easing: "easeOut" },
        { t: 600, value: 1, easing: "easeOut" },
      ],
    };
    const commands = planEntranceCommands("zoom-in", element, scene([existing]));
    // 淡入的 opacity 轨被清掉（缩放不会同时淡入），再写 scale
    expect(commands.map((command) => `${command.kind}:${command.property}`)).toEqual([
      "animation.remove:opacity",
      "animation.add:scale",
    ]);
  });

  it("换回同一个预设：同属性先删后加，不会撞 VALIDATION", () => {
    const element = makeElement();
    const existing: AnimationTrack = {
      targetId: "el1",
      property: "scale",
      keyframes: [
        { t: 0, value: 0.6, easing: "easeOut" },
        { t: 600, value: 1, easing: "easeOut" },
      ],
    };
    expect(
      planEntranceCommands("zoom-out", element, scene([existing])).map((command) => command.kind),
    ).toEqual(["animation.remove", "animation.add"]);
  });

  it("不碰别的元素的轨，也不碰 width / height", () => {
    const element = makeElement();
    const others: AnimationTrack[] = [
      {
        targetId: "other",
        property: "opacity",
        keyframes: [
          { t: 0, value: 0, easing: "easeOut" },
          { t: 600, value: 1, easing: "easeOut" },
        ],
      },
      {
        targetId: "el1",
        property: "width",
        keyframes: [
          { t: 0, value: 0.1, easing: "linear" },
          { t: 600, value: 0.4, easing: "linear" },
        ],
      },
    ];
    const commands = planEntranceCommands("fade", element, scene(others));
    expect(commands.map((command) => command.property)).toEqual(["opacity"]);
    expect(ENTRANCE_OWNED_PROPERTIES).not.toContain("width");
    expect(ENTRANCE_OWNED_PROPERTIES).toContain("wipe");
    expect(ENTRANCE_OWNED_PROPERTIES).toContain("reveal");
  });

  it("清除：只删这个元素现存的轨，空手时不发命令", () => {
    const element = makeElement();
    const existing: AnimationTrack[] = [
      {
        targetId: "el1",
        property: "y",
        keyframes: [
          { t: 0, value: 0.4, easing: "easeOut" },
          { t: 600, value: 0.3, easing: "easeOut" },
        ],
      },
      {
        targetId: "other",
        property: "y",
        keyframes: [
          { t: 0, value: 0.4, easing: "easeOut" },
          { t: 600, value: 0.3, easing: "easeOut" },
        ],
      },
    ];
    expect(planClearEntranceCommands(element, scene(existing))).toEqual([
      { kind: "animation.remove", sceneId: "s1", elementId: "el1", property: "y" },
    ]);
    expect(planClearEntranceCommands(element, scene())).toEqual([]);
  });

  it("换回数值预设时擦除轨被清掉（wipe 也在接管清单里）", () => {
    const element = makeElement();
    const existing: AnimationTrack = {
      targetId: "el1",
      property: "wipe",
      keyframes: [
        { t: 0, value: 0, easing: "easeOut" },
        { t: 600, value: 1, easing: "easeOut" },
      ],
    };
    // 命令按 ENTRANCE_OWNED_PROPERTIES 的顺序生成：opacity 在 wipe 之前
    expect(
      planEntranceCommands("fade", element, scene([existing])).map(
        (command) => `${command.kind}:${command.property}`,
      ),
    ).toEqual(["animation.add:opacity", "animation.remove:wipe"]);
  });

  it("打字机打到图片元素上：不发任何命令（空轨即空计划）", () => {
    const image = createElement(
      "image",
      {
        src: "https://example.com/a.png",
        transform: { x: 0.1, y: 0.1, width: 0.5, height: 0.5, rotation: 0 },
      },
      { id: "img1" },
    );
    expect(planEntranceCommands("typewriter", image, scene())).toEqual([]);
  });

  it("每条命令都指向同一个元素与场景", () => {
    const element = makeElement();
    const commands = planEntranceCommands("slide-up", element, scene());
    for (const command of commands) {
      expect(command.sceneId).toBe("s1");
      expect(command.elementId).toBe("el1");
    }
    expect(trackOf("y", [])).toBeUndefined();
  });
});

describe("T55 退场预设：展开成末尾的关键帧", () => {
  it("10 个退场预设齐、id 不重，且与入场一一对应", () => {
    expect(EXIT_PRESETS).toHaveLength(10);
    expect(new Set(EXIT_PRESETS.map((preset) => preset.id)).size).toBe(10);
    for (const preset of EXIT_PRESETS) {
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.hint.length).toBeGreaterThan(0);
    }
  });

  it("淡出：opacity 1 → 0，落在元素最后 600ms（3000−600=2400 起）", () => {
    expect(planExit("fade-out", makeElement())[0]).toEqual({
      property: "opacity",
      keyframes: [
        { t: 2400, value: 1, easing: "easeIn" },
        { t: 3000, value: 0, easing: "easeIn" },
      ],
    });
  });

  it("位移类退场从原位往外走：上滑出 y 减自身高度 1.2 倍", () => {
    const [track] = planExit("slide-up-out", makeElement());
    expect(track?.keyframes[0]?.value).toBe(0.3);
    expect(track?.keyframes[1]?.value).toBeCloseTo(0.3 - 0.144, 10);
    // 方向相反：下滑出是加
    expect(planExit("slide-down-out", makeElement())[0]?.keyframes[1]?.value).toBeCloseTo(0.444, 10);
  });

  it("缩放 / 擦除 / 旋转退场各自的端点", () => {
    expect(planExit("zoom-in-out", makeElement())[0]?.keyframes.map((f) => f.value)).toEqual([1, 1.6]);
    expect(planExit("zoom-out-out", makeElement())[0]?.keyframes.map((f) => f.value)).toEqual([1, 0.4]);
    expect(planExit("spin-out", makeElement())[0]?.keyframes.map((f) => f.value)).toEqual([0, 90]);
    expect(planExit("wipe-out", makeElement())[0]?.keyframes.map((f) => f.value)).toEqual([1, 0]);
  });

  it("打字机出：文字元素 reveal 1 → 0；非文字元素空轨", () => {
    expect(planExit("typewriter-out", makeElement())[0]).toMatchObject({ property: "reveal" });
    const image = createElement(
      "image",
      {
        src: "https://example.com/a.png",
        transform: { x: 0.1, y: 0.1, width: 0.5, height: 0.5, rotation: 0 },
      },
      { id: "img1" },
    );
    expect(planExit("typewriter-out", image)).toEqual([]);
  });

  it("元素时长比 600 还短时，退场从 0 开始（覆盖整个在场区间）", () => {
    const short = makeElement({ duration: 300 });
    expect(planExit("fade-out", short)[0]?.keyframes.map((frame) => frame.t)).toEqual([0, 300]);
  });
});

describe("T55 入场与退场共用一条轨：只改各自那一端", () => {
  const fadeTrack: AnimationTrack = {
    targetId: "el1",
    property: "opacity",
    keyframes: [
      { t: 0, value: 0, easing: "easeOut" },
      { t: 600, value: 1, easing: "easeOut" },
    ],
  };

  it("已有淡入时加淡出：一条四帧轨，头尾各一段", () => {
    const commands = planExitCommands("fade-out", makeElement(), scene([fadeTrack]));
    expect(commands.map((command) => command.kind)).toEqual(["animation.remove", "animation.add"]);
    const add = commands[1];
    expect(add?.kind === "animation.add" ? add.keyframes.map((frame) => frame.t) : []).toEqual([
      0, 600, 2400, 3000,
    ]);
  });

  it("已有淡出时加淡入：退场那一段原样保留", () => {
    const fadeOut: AnimationTrack = {
      targetId: "el1",
      property: "opacity",
      keyframes: [
        { t: 2400, value: 1, easing: "easeIn" },
        { t: 3000, value: 0, easing: "easeIn" },
      ],
    };
    const commands = planEntranceCommands("fade", makeElement(), scene([fadeOut]));
    const add = commands.find((command) => command.kind === "animation.add");
    expect(add?.kind === "animation.add" ? add.keyframes.map((frame) => frame.t) : []).toEqual([
      0, 600, 2400, 3000,
    ]);
  });

  it("淡入 + 淡出之后换入场预设：退场那一段还在（不能顺手抹掉）", () => {
    const both: AnimationTrack = {
      targetId: "el1",
      property: "opacity",
      keyframes: [
        { t: 0, value: 0, easing: "easeOut" },
        { t: 600, value: 1, easing: "easeOut" },
        { t: 2400, value: 1, easing: "easeIn" },
        { t: 3000, value: 0, easing: "easeIn" },
      ],
    };
    const commands = planEntranceCommands("zoom-in", makeElement(), scene([both]));
    // 头段被摘掉，尾段留给退场：先删整条（add 撞轨），再用保留尾段的新轨补回来
    expect(commands.map((command) => `${command.kind}:${command.property}`)).toEqual(
      expect.arrayContaining(["animation.remove:opacity", "animation.add:opacity"]),
    );
    const opacity = commands.find(
      (command) => command.property === "opacity" && command.kind === "animation.add",
    );
    expect(
      opacity?.kind === "animation.add" ? opacity.keyframes.map((frame) => frame.t) : [],
    ).toEqual([2400, 3000]);
  });

  it("换退场预设：别的属性上的旧退场段被摘掉，入场段保留", () => {
    const both: AnimationTrack = {
      targetId: "el1",
      property: "opacity",
      keyframes: [
        { t: 0, value: 0, easing: "easeOut" },
        { t: 600, value: 1, easing: "easeOut" },
        { t: 2400, value: 1, easing: "easeIn" },
        { t: 3000, value: 0, easing: "easeIn" },
      ],
    };
    const commands = planExitCommands("wipe-out", makeElement(), scene([both]));
    const opacity = commands.find(
      (command) => command.property === "opacity" && command.kind === "animation.add",
    );
    expect(
      opacity?.kind === "animation.add" ? opacity.keyframes.map((frame) => frame.t) : [],
    ).toEqual([0, 600]);
    expect(commands.some((command) => command.property === "wipe" && command.kind === "animation.add")).toBe(
      true,
    );
  });

  it("重复点同一个退场预设：轨没变就不发命令（不制造无意义的历史步）", () => {
    const current: AnimationTrack = {
      targetId: "el1",
      property: "opacity",
      keyframes: [
        { t: 2400, value: 1, easing: "easeIn" },
        { t: 3000, value: 0, easing: "easeIn" },
      ],
    };
    expect(planExitCommands("fade-out", makeElement(), scene([current]))).toEqual([]);
  });

  it("退场清除另一端：元素只剩 1 帧的轨直接删掉（schema 要求 min 2）", () => {
    const lonely: AnimationTrack = {
      targetId: "el1",
      property: "opacity",
      keyframes: [
        { t: 0, value: 0, easing: "easeOut" },
        { t: 100, value: 0.2, easing: "easeOut" },
        { t: 2400, value: 1, easing: "easeIn" },
      ],
    };
    const commands = planEntranceCommands("zoom-in", makeElement(), scene([lonely]));
    const opacity = commands.find((command) => command.property === "opacity");
    // 头段摘掉后剩 [2400] 一帧，不够两帧 → 整条删
    expect(opacity?.kind).toBe("animation.remove");
  });
});
