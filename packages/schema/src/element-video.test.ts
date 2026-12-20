/**
 * VideoElement 的速率与素材内 in/out（E-04）。
 *
 * 三类断言分开写，因为它们拒错的地方不同：
 * - `rate` / `mediaIn` 的边界是**单字段**范围，`Element.safeParse` 就能判；
 * - `mediaOut > mediaIn` 是**跨字段**，元素自身判不了（strictObject 一挂 superRefine
 *   就退化，discriminatedUnion 编不过），所以那条落在 `Doc` 的 superRefine 上，
 *   用例必须给整份文档。
 * - "不写就没有这个键"单独钉一次：它决定老文档渲染不变、不需要迁移。
 */
import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION } from "./constants";
import { Element } from "./element";
import { safeParseDoc } from "./parse";

const video = {
  id: "v1",
  type: "video" as const,
  src: "https://cdn.example.com/a.webm",
  transform: { x: 0.1, y: 0.1, width: 0.5, height: 0.3 },
  timing: { start: 0, duration: 3000 },
};

function parseVideo(patch: Record<string, unknown>) {
  return Element.safeParse({ ...video, ...patch });
}

/** 把一段视频塞进整份文档，用于跨字段校验 */
function docWith(patch: Record<string, unknown>): unknown {
  return {
    version: SCHEMA_VERSION,
    id: "doc_video_rate",
    title: "视频速率用例",
    canvas: { width: 1920, height: 1080, background: "#FFFFFF", fps: 30 },
    scenes: [
      {
        id: "s1",
        name: "场景 1",
        duration: 5000,
        background: "#FFFFFF",
        elements: [{ ...video, fit: "cover", muted: true, loop: false, volume: 1, ...patch }],
        audio: [],
        animations: [],
      },
    ],
  };
}

describe("VideoElement 速率（E-04）", () => {
  it("缺省：解析结果里没有 rate / mediaIn / mediaOut 三个键（老文档零迁移）", () => {
    const parsed = parseVideo({});
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect("rate" in parsed.data).toBe(false);
    expect("mediaIn" in parsed.data).toBe(false);
    expect("mediaOut" in parsed.data).toBe(false);
  });

  it("区间端点 0.5 与 2 都收，中间值原样保留", () => {
    for (const rate of [0.5, 0.75, 1, 1.25, 2]) {
      const parsed = parseVideo({ rate });
      expect(parsed.success).toBe(true);
      if (!parsed.success) continue;
      expect((parsed.data as { rate?: number }).rate).toBe(rate);
    }
  });

  it("越界速率一律拒：0.49 / 2.01 不许过（不做 clamp，静默改作者输入比报错更坏）", () => {
    expect(parseVideo({ rate: 0.49 }).success).toBe(false);
    expect(parseVideo({ rate: 2.01 }).success).toBe(false);
    expect(parseVideo({ rate: 0 }).success).toBe(false);
    expect(parseVideo({ rate: Number.NaN }).success).toBe(false);
  });

  it("mediaIn / mediaOut 是非负整数毫秒：-1 与小数都拒", () => {
    expect(parseVideo({ mediaIn: -1 }).success).toBe(false);
    expect(parseVideo({ mediaIn: 0 }).success).toBe(true);
    expect(parseVideo({ mediaOut: 2500 }).success).toBe(true);
    expect(parseVideo({ mediaOut: 12.5 }).success).toBe(false);
  });
});

describe("素材内区间的跨字段校验（落在 Doc 的 superRefine）", () => {
  it("mediaOut > mediaIn 合法", () => {
    expect(safeParseDoc(docWith({ mediaIn: 1000, mediaOut: 4000 })).success).toBe(true);
  });

  it("mediaOut === mediaIn 拒：那是一层恒不可画的视频，渲染期只会静默消失", () => {
    const result = safeParseDoc(docWith({ mediaIn: 1000, mediaOut: 1000 }));
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues[0]?.message).toContain("素材终点必须大于素材起点");
    expect(result.error.issues[0]?.path).toEqual(["scenes", 0, "elements", 0, "mediaOut"]);
  });

  it("mediaOut < mediaIn 拒", () => {
    expect(safeParseDoc(docWith({ mediaIn: 3000, mediaOut: 2000 })).success).toBe(false);
  });

  it("只写一端不参与比较：只有 mediaIn 或只有 mediaOut 都合法", () => {
    expect(safeParseDoc(docWith({ mediaIn: 5000 })).success).toBe(true);
    expect(safeParseDoc(docWith({ mediaOut: 10 })).success).toBe(true);
  });
});
