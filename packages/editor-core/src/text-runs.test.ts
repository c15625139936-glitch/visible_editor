/**
 * `text.runs` 命令（E-03，第 28 条）。
 *
 * 六条判据，都断言具体值：
 * ① 写入后 `text` 是分段的拼接（不变量由命令自己维护，不指望调用方）；
 * ② 同值重复写返回**同一个 doc 引用**（UI 每次失焦都提交，不能每次压一层历史）；
 * ③ `null` 清除：键真被删掉，`text` 保持原文；
 * ④ 非文字元素 → VALIDATION；空数组 → VALIDATION（schema min 1 的意图提前说出来）；
 * ⑤ 走 `element.patch` 改 `text` 时 `runs` 被摘掉（整段重写 = 重新输入）；
 * ⑥ 逆命令：`null` 能回到"原本没有分段"的状态，也能把原分段写回来。
 */
import { describe, expect, it } from "vitest";
import { safeParseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { applyCommand, invertCommand } from "./apply";

function makeDoc(): Doc {
  const result = safeParseDoc({
    version: 1,
    id: "doc-text-runs",
    title: "富文本命令",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF" },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 3000,
        background: "#FFFFFF",
        audio: [],
        animations: [],
        elements: [
          {
            id: "t1",
            type: "text",
            text: "一二三四",
            transform: { x: 0.1, y: 0.1, width: 0.5, height: 0.2 },
            timing: { start: 0, duration: 3000 },
            style: { fontSize: 32 },
          },
          {
            id: "r1",
            type: "shape",
            shape: "rect",
            transform: { x: 0.1, y: 0.5, width: 0.2, height: 0.2 },
            timing: { start: 0, duration: 3000 },
          },
        ],
      },
    ],
  });
  if (!result.success) throw new Error(`fixture 不合法：${result.error.message}`);
  return result.data;
}

const runs = [
  { text: "一", bold: true },
  { text: "二" },
  { text: "三四", underline: true, color: "#D92D20" },
];

describe("text.runs", () => {
  it("写入三段：text 同步成拼接结果，runs 原样落库", () => {
    const result = applyCommand(makeDoc(), { kind: "text.runs", sceneId: "s1", elementId: "t1", runs });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const element = result.doc.scenes[0]?.elements[0];
    if (element?.type !== "text") throw new Error("元素丢了");
    expect(element.text).toBe("一二三四");
    expect(element.runs).toEqual(runs);
  });

  it("改一个字：text 随之变，其余段不动", () => {
    const first = applyCommand(makeDoc(), { kind: "text.runs", sceneId: "s1", elementId: "t1", runs });
    if (!first.ok) throw new Error("首次写入失败");
    const nextRuns = [runs[0]!, runs[1]!, { ...runs[2]!, text: "五六" }];
    const second = applyCommand(first.doc, { kind: "text.runs", sceneId: "s1", elementId: "t1", runs: nextRuns });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const element = second.doc.scenes[0]?.elements[0];
    if (element?.type !== "text") throw new Error("元素丢了");
    expect(element.text).toBe("一二五六");
  });

  it("同值重复写返回同一个 doc（不压空历史）", () => {
    const first = applyCommand(makeDoc(), { kind: "text.runs", sceneId: "s1", elementId: "t1", runs });
    if (!first.ok) throw new Error("首次写入失败");
    const again = applyCommand(first.doc, { kind: "text.runs", sceneId: "s1", elementId: "t1", runs: [...runs] });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.doc).toBe(first.doc);
  });

  it("null 清除：runs 键被删掉，text 保持", () => {
    const first = applyCommand(makeDoc(), { kind: "text.runs", sceneId: "s1", elementId: "t1", runs });
    if (!first.ok) throw new Error("首次写入失败");
    const cleared = applyCommand(first.doc, { kind: "text.runs", sceneId: "s1", elementId: "t1", runs: null });
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;
    const element = cleared.doc.scenes[0]?.elements[0];
    if (element?.type !== "text") throw new Error("元素丢了");
    expect("runs" in element).toBe(false);
    expect(element.text).toBe("一二三四");
  });

  it("本来就没有分段时清除是幂等的（同一 doc 引用）", () => {
    const doc = makeDoc();
    const cleared = applyCommand(doc, { kind: "text.runs", sceneId: "s1", elementId: "t1", runs: null });
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;
    expect(cleared.doc).toBe(doc);
  });

  it("空数组被拒：VALIDATION（分段至少要有一段）", () => {
    const result = applyCommand(makeDoc(), { kind: "text.runs", sceneId: "s1", elementId: "t1", runs: [] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("VALIDATION");
    expect(result.error.message).toContain("至少要有一段");
  });

  it("非文字元素被拒：VALIDATION 并说明类型", () => {
    const result = applyCommand(makeDoc(), { kind: "text.runs", sceneId: "s1", elementId: "r1", runs });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("VALIDATION");
    expect(result.error.message).toContain("shape");
  });

  it("元素 / 场景不存在：NOT_FOUND", () => {
    const noElement = applyCommand(makeDoc(), { kind: "text.runs", sceneId: "s1", elementId: "nope", runs });
    expect(noElement.ok).toBe(false);
    if (!noElement.ok) expect(noElement.error.kind).toBe("NOT_FOUND");
    const noScene = applyCommand(makeDoc(), { kind: "text.runs", sceneId: "s9", elementId: "t1", runs });
    expect(noScene.ok).toBe(false);
    if (!noScene.ok) expect(noScene.error.kind).toBe("NOT_FOUND");
  });
});

describe("text.runs 与 element.patch 的边界", () => {
  it("patch 改 text：runs 被摘掉（整段重写等于重新输入）", () => {
    const first = applyCommand(makeDoc(), { kind: "text.runs", sceneId: "s1", elementId: "t1", runs });
    if (!first.ok) throw new Error("首次写入失败");
    const patched = applyCommand(first.doc, {
      kind: "element.patch",
      sceneId: "s1",
      elementId: "t1",
      path: "text",
      value: "重来一遍",
    });
    expect(patched.ok).toBe(true);
    if (!patched.ok) return;
    const element = patched.doc.scenes[0]?.elements[0];
    if (element?.type !== "text") throw new Error("元素丢了");
    expect(element.text).toBe("重来一遍");
    expect("runs" in element).toBe(false);
  });

  it("patch 直接写 runs 被拒：只能走 text.runs", () => {
    const result = applyCommand(makeDoc(), {
      kind: "element.patch",
      sceneId: "s1",
      elementId: "t1",
      path: "runs",
      value: runs,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe("VALIDATION");
    expect(result.error.message).toContain("runs");
  });
});

describe("text.runs 逆命令", () => {
  it("原本没有分段：逆命令是 runs: null", () => {
    const doc = makeDoc();
    const command = { kind: "text.runs" as const, sceneId: "s1", elementId: "t1", runs };
    const inverse = invertCommand(doc, command);
    expect(inverse).toEqual({ ...command, runs: null });
  });

  it("原本有三段：逆命令带回原三段", () => {
    const first = applyCommand(makeDoc(), { kind: "text.runs", sceneId: "s1", elementId: "t1", runs });
    if (!first.ok) throw new Error("首次写入失败");
    const reverseRuns = [{ text: "一二三四" }];
    const command = { kind: "text.runs" as const, sceneId: "s1", elementId: "t1", runs: reverseRuns };
    const inverse = invertCommand(first.doc, command);
    expect(inverse).toEqual({ ...command, runs });
  });

  it("逆命令回放能把文档恢复到写之前（字段级一致）", () => {
    const doc = makeDoc();
    const command = { kind: "text.runs" as const, sceneId: "s1", elementId: "t1", runs };
    const forward = applyCommand(doc, command);
    if (!forward.ok) throw new Error("写入失败");
    // `invertCommand` 的返回是三态（单条 / 序列 / null）；这条命令的逆一定是单条，
    // 这里断言到底，避免把 `readonly DocCommand[]` 塞进 applyCommand 的 TS 错误
    const inverse = invertCommand(doc, command);
    if (inverse === null || Array.isArray(inverse)) throw new Error("逆命令应为单条");
    const back = applyCommand(forward.doc, inverse as Parameters<typeof applyCommand>[1]);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    // 引用不会相同：清除 runs 要重建 element/scene/doc 三层
    expect(back.doc).toStrictEqual(doc);
  });
});
