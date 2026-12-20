/**
 * 文字富文本（E-03）：分段、整块下划线、随内容撑高。
 *
 * 三类断言分开写，因为它们拒错的地方不同：
 * - 段内字段（`bold` / `color`）是**白名单**：`strictObject` 一拒就是整份文档非法；
 * - `runs` 拼接 == `text` 是**跨字段**，元素自身判不了（superRefine 会让 discriminatedUnion
 *   编不过），只能落在 `Doc` 上，用例必须给整份文档；
 * - "不写就没有这个键"单独钉一次：老文档解析后不能凭空多出 `underline` / `runs`。
 */
import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION } from "./constants";
import { Element, TEXT_RUNS_MAX } from "./element";
import { safeParseDoc } from "./parse";

const text = {
  id: "t1",
  type: "text" as const,
  text: "一二三四",
  transform: { x: 0.2, y: 0.2, width: 0.4, height: 0.12 },
  timing: { start: 0, duration: 3000 },
  style: { fontSize: 32 },
};

function parseText(patch: Record<string, unknown>) {
  return Element.safeParse({ ...text, ...patch });
}

function docWith(patch: Record<string, unknown>): unknown {
  return {
    version: SCHEMA_VERSION,
    id: "doc_text_rich",
    title: "富文本用例",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
    scenes: [
      {
        id: "s1",
        name: "场景 1",
        duration: 5000,
        background: "#FFFFFF",
        elements: [{ ...text, ...patch }],
        audio: [],
        animations: [],
      },
    ],
  };
}

describe("E-03 分段", () => {
  it("三段全字段：原样解析出三个对象", () => {
    const result = parseText({
      runs: [
        { text: "一", bold: true },
        { text: "二", italic: true, underline: true },
        { text: "三四", color: "#D92D20" },
      ],
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.type === "text" && result.data.runs).toHaveLength(3);
  });

  it("段内多余键（href）：白名单直接拒", () => {
    const result = parseText({ runs: [{ text: "一", href: "javascript:alert(1)" }] });
    expect(result.success).toBe(false);
  });

  it("空文字段被拒（min 1）", () => {
    expect(parseText({ runs: [{ text: "" }] }).success).toBe(false);
  });

  it("段数上限 50：51 段拒", () => {
    const runs = Array.from({ length: TEXT_RUNS_MAX + 1 }, () => ({ text: "一" }));
    expect(parseText({ runs }).success).toBe(false);
  });

  it("非法颜色被拒", () => {
    expect(parseText({ runs: [{ text: "一", color: "red" }] }).success).toBe(false);
  });
});

describe("E-03 文本不变量（Doc 层）", () => {
  it("拼接等于 text：整份文档通过", () => {
    expect(safeParseDoc(docWith({ runs: [{ text: "一二" }, { text: "三四", bold: true }] })).success).toBe(true);
  });

  it("拼接不等于 text：整份文档被拒，报错指到 runs", () => {
    const result = safeParseDoc(docWith({ runs: [{ text: "一二" }, { text: "四" }] }));
    expect(result.success).toBe(false);
    if (result.success) return;
    const issue = result.error.issues.find((item) => item.message.includes("分段拼接"));
    expect(issue?.path).toEqual(["scenes", 0, "elements", 0, "runs"]);
  });

  it("没有 runs 时不检查不变量（老文档照常通过）", () => {
    expect(safeParseDoc(docWith({ text: "任意内容" })).success).toBe(true);
  });
});

describe("E-03 整块下划线 / 随内容撑高", () => {
  it("都不写：解析结果里没有这两个键（老文档零迁移）", () => {
    const result = parseText({});
    expect(result.success).toBe(true);
    if (!result.success || result.data.type !== "text") return;
    expect("underline" in result.data.style).toBe(false);
    expect("autoHeight" in result.data.style).toBe(false);
    expect("runs" in result.data).toBe(false);
  });

  it("写 true 就保留 true", () => {
    const result = parseText({ style: { fontSize: 32, underline: true, autoHeight: true } });
    expect(result.success).toBe(true);
    if (!result.success || result.data.type !== "text") return;
    expect(result.data.style.underline).toBe(true);
    expect(result.data.style.autoHeight).toBe(true);
  });
});
