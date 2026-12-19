import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION } from "./constants";
import type { Doc } from "./doc";
import { describeIssues, parseDoc, safeParseDoc } from "./parse";

const validDoc = (): Doc =>
  ({
    version: SCHEMA_VERSION,
    id: "doc_demo",
    title: "示例作品",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
    scenes: [
      {
        id: "scene_1",
        name: "开场",
        duration: 5000,
        background: "#0F172A",
        elements: [
          {
            id: "title_1",
            type: "text",
            text: "可视化编辑器",
            transform: { x: 0.1, y: 0.4, width: 0.8, height: 0.2, rotation: 0 },
            timing: { start: 0, duration: 3000 },
            opacity: 1,
            zIndex: 1,
            locked: false,
            style: {
              fontSize: 64,
              fontFamily: "system-ui",
              fontWeight: 400,
              color: "#FFFFFF",
              align: "left",
              lineHeight: 1.4,
              letterSpacing: 0,
            },
          },
        ],
        audio: [],
        animations: [
          {
            targetId: "title_1",
            property: "opacity",
            keyframes: [
              { t: 0, value: 0, easing: "easeOut" },
              { t: 800, value: 1, easing: "linear" },
            ],
          },
        ],
      },
    ],
  }) as Doc;

describe("DocSchema", () => {
  it("接受合法文档并补全默认值", () => {
    const doc = parseDoc(validDoc());
    expect(doc.scenes).toHaveLength(1);
    expect(doc.scenes[0]?.elements[0]?.opacity).toBe(1);
    expect(doc.canvas.fps).toBe(30);
  });

  it("元素结束时间超出场景时长时报错", () => {
    const input = validDoc();
    input.scenes[0]!.elements[0]!.timing.duration = 6000;
    const result = safeParseDoc(input);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(describeIssues(result.error)).toContain("超出场景时长 5000ms");
    }
  });

  it("场景内元素 id 重复时报错", () => {
    const input = validDoc();
    input.scenes[0]!.elements.push({ ...input.scenes[0]!.elements[0]! });
    const result = safeParseDoc(input);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(describeIssues(result.error)).toContain("元素 id 重复");
    }
  });

  it("动画指向不存在的元素时报错", () => {
    const input = validDoc();
    input.scenes[0]!.animations[0]!.targetId = "ghost";
    const result = safeParseDoc(input);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(describeIssues(result.error)).toContain("指向不存在的元素");
    }
  });

  it("关键帧时间不严格递增时报错", () => {
    const input = validDoc();
    input.scenes[0]!.animations[0]!.keyframes[1]!.t = 0;
    const result = safeParseDoc(input);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(describeIssues(result.error)).toContain("严格递增");
    }
  });

  it("T54：wipe / reveal 可以当轨的 property（它们没有对应元素字段，但动画覆盖表要用）", () => {
    const input = validDoc();
    input.scenes[0]!.animations = [
      {
        targetId: "title_1",
        property: "wipe",
        keyframes: [
          { t: 0, value: 0, easing: "easeOut" },
          { t: 600, value: 1, easing: "easeOut" },
        ],
      },
      {
        targetId: "title_1",
        property: "reveal",
        keyframes: [
          { t: 0, value: 0, easing: "easeOut" },
          { t: 600, value: 1, easing: "easeOut" },
        ],
      },
    ];
    const result = safeParseDoc(input);
    expect(result.success).toBe(true);

    // 反例：不在枚举里的属性名照样拒
    input.scenes[0]!.animations = [
      {
        targetId: "title_1",
        property: "blur" as never,
        keyframes: [
          { t: 0, value: 0, easing: "linear" },
          { t: 600, value: 1, easing: "linear" },
        ],
      },
    ];
    expect(safeParseDoc(input).success).toBe(false);
  });

  it("未知字段被 strict 拒绝", () => {
    const input = { ...validDoc(), unexpected: true } as unknown;
    const result = safeParseDoc(input);
    expect(result.success).toBe(false);
  });
});
