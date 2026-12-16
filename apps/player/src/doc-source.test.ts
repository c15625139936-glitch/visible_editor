import { describe, expect, it } from "vitest";
import { locateFrame, resolveScene } from "@repo/engine";
import { SCHEMA_VERSION } from "@repo/schema";
import { parseDocFromSearch, readDocResult, readStartMs } from "./doc-source.ts";

function toParam(value: unknown): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(JSON.stringify(value))) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const MINI: unknown = {
  version: SCHEMA_VERSION,
  id: "doc-player-test",
  title: "播放页测试",
  canvas: { width: 1280, height: 720 },
  scenes: [
    {
      id: "a",
      name: "甲",
      duration: 5000,
      elements: [
        {
          id: "t-a",
          type: "text",
          timing: { start: 0, duration: 5000 },
          transform: { x: 0.1, y: 0.1, width: 0.5, height: 0.2 },
          text: "甲幕",
          style: { fontSize: 40 },
        },
      ],
    },
    {
      id: "b",
      name: "乙",
      duration: 3000,
      elements: [
        {
          id: "probe-visible-3000",
          type: "shape",
          shape: "rect",
          timing: { start: 0, duration: 3000 },
          transform: { x: 0.86, y: 0.06, width: 0.08, height: 0.08 },
        },
      ],
    },
  ],
};

const PARAM = "?doc=" + toParam(MINI);

function probeVisible(localT: number): boolean {
  const doc = parseDocFromSearch(PARAM);
  const sceneB = doc.scenes[1];
  if (sceneB === undefined) throw new Error("测试素材缺第二个场景");
  const item = resolveScene(sceneB, localT).elements[0];
  if (item === undefined) throw new Error("测试素材缺探针元素");
  return item.visible;
}

describe("?doc= 解析", () => {
  it("能解出文档，中文标题与场景数原样不变", () => {
    const doc = parseDocFromSearch(PARAM);
    expect(doc.title).toBe("播放页测试");
    expect(doc.scenes.length).toBe(2);
    expect(doc.scenes[1]?.elements[0]?.timing.duration).toBe(3000);
  });

  it("缺 ?doc= 必须抛错，不静默回退", () => {
    expect(() => parseDocFromSearch("")).toThrow(/缺少 \?doc=/);
    expect(() => parseDocFromSearch("?foo=1")).toThrow(/缺少 \?doc=/);
  });

  it("非法 base64url 必须抛错", () => {
    expect(() => parseDocFromSearch("?doc=%%%")).toThrow(/不是合法的 base64url/);
  });

  it("合法 base64 但文档不合法必须抛错（例如场景时长为 0）", () => {
    const bad = { ...(MINI as Record<string, unknown>), scenes: [{ id: "z", name: "零", duration: 0, elements: [] }] };
    expect(() => parseDocFromSearch("?doc=" + toParam(bad))).toThrow(/文档不合法/);
  });

  it("readDocResult 不抛，把原文交给页面显示", () => {
    const missing = readDocResult("");
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.message).toContain("?doc=");
    expect(readDocResult(PARAM).ok).toBe(true);
  });
});

describe("P1 可见性解析边界（不读渲染结果）", () => {
  it("localT=2999 可见、3000 不可见（左闭右开）", () => {
    expect(probeVisible(2999)).toBe(true);
    expect(probeVisible(3000)).toBe(false);
  });

  it("反证：偏一帧（+33ms 到 3032）可见性必须翻转为不可见", () => {
    expect(probeVisible(2999)).toBe(true);
    expect(probeVisible(3032)).toBe(false);
  });
});

describe("P2 场景边界 + L1 换算精度", () => {
  it("4999 落场景 A、5000 落场景 B", () => {
    const doc = parseDocFromSearch(PARAM);
    expect(locateFrame(doc, 4999)?.sceneIndex).toBe(0);
    expect(locateFrame(doc, 5000)?.sceneIndex).toBe(1);
  });

  it("t=7999 的 localT 精确等于 2999，证明 L1 没有把边界放到错的地方", () => {
    const doc = parseDocFromSearch(PARAM);
    expect(locateFrame(doc, 7999)?.localT).toBe(2999);
  });

  it("t 到达总长（8000）返回 null，不夹取、不抛错", () => {
    const doc = parseDocFromSearch(PARAM);
    expect(locateFrame(doc, 8000)).toBeNull();
    expect(locateFrame(doc, -1)).toBeNull();
  });
});

describe("?t= 起始定位（判据输入，不是进度条）", () => {
  it("给了整数毫秒就原样采用", () => {
    expect(readStartMs("?t=1500")).toBe(1500);
    expect(readStartMs("?doc=x&t=7999")).toBe(7999);
  });

  it("缺省、负数、非整数一律回 0，不抛错", () => {
    expect(readStartMs("")).toBe(0);
    expect(readStartMs("?t=-1")).toBe(0);
    expect(readStartMs("?t=1500.5")).toBe(0);
    expect(readStartMs("?t=abc")).toBe(0);
  });
});

describe("T40-e：`#doc=` 片段承载超长文档", () => {
  it("只有 #doc= 也能解析出文档", () => {
    const doc = parseDocFromSearch("", `#doc=${toParam(MINI)}`);
    expect(doc.id).toBe("doc-player-test");
  });

  it("?doc= 与 #doc= 同现：查询串优先，片段不参与", () => {
    // 片段故意给非法 base64：若被读到就会抛错，绿了就证明优先级生效
    const doc = parseDocFromSearch(`?doc=${toParam(MINI)}`, "#doc=!!!not-base64!!!");
    expect(doc.id).toBe("doc-player-test");
  });

  it("两者都没有时报错文案同时点名 ?doc= 与 #doc=", () => {
    expect(() => parseDocFromSearch("", "")).toThrow(/#doc=/u);
    expect(() => parseDocFromSearch("", "#t=0")).toThrow(/#doc=/u);
  });

  it("readDocResult 同样认片段，失败转 message 不抛", () => {
    expect(readDocResult("", `#doc=${toParam(MINI)}`).ok).toBe(true);
    const bad = readDocResult("", "#doc=%%%");
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(bad.message).toContain("base64url");
  });
});
