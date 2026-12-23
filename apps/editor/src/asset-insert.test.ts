/**
 * CAN-01b：素材 → 音频条的计划层用例。纯函数，不起 React、不连库。
 *
 * 重点不在"能插"（那是显然的），而在三个**必须拒绝**的场合：
 * 满了不静默替换、时长未知不猜值、越界不钳到末尾。这三条一旦退化成"尽力而为"，
 * 用户看到的是"插进去了"，听到的是"少了半截"或"没声音"。
 */
import { describe, expect, it } from "vitest";
import { LIMITS } from "@repo/schema";
import { Element } from "@repo/schema";
import {
  INSERT_BOX_RATIO,
  assetDurationLabel,
  assetReferences,
  assetSizeLabel,
  fitRect,
  insertionStartMs,
  planAudioInsertion,
  planMediaInsertion,
} from "./asset-insert.ts";

const cue = (id: string, start: number, duration: number) => ({ id, start, duration });

describe("插入点", () => {
  it("没有音频就是 0；有音频接在最靠后的末尾（不是最长那条的末尾）", () => {
    expect(insertionStartMs({ duration: 6000, audio: [] })).toBe(0);
    expect(insertionStartMs({ duration: 6000, audio: [cue("a", 0, 2000)] })).toBe(2000);
    // 短但靠后的那条决定末尾：1000+1000=2000 与 3000+500=3500，取 3500
    expect(insertionStartMs({ duration: 6000, audio: [cue("a", 1000, 1000), cue("b", 3000, 500)] })).toBe(3500);
  });
});

describe("可以插", () => {
  it("空场景：起点 0，默认音量 1、不循环、无淡入淡出，时长按素材四舍五入", () => {
    const plan = planAudioInsertion({
      scene: { duration: 6000, audio: [] },
      asset: { durationMs: 4123.6 },
      src: "https://x/y.wav",
      id: "cue-1",
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.cue).toEqual({
      id: "cue-1",
      src: "https://x/y.wav",
      start: 0,
      duration: 4124,
      volume: 1,
      loop: false,
      fadeIn: 0,
      fadeOut: 0,
    });
  });

  it("刚好贴到场景末尾算合法（等于不是越界）", () => {
    const plan = planAudioInsertion({
      scene: { duration: 6000, audio: [cue("a", 0, 3000)] },
      asset: { durationMs: 3000 },
      src: "https://x/y.wav",
      id: "cue-2",
    });
    expect(plan.ok).toBe(true);
  });
});

describe("必须拒绝", () => {
  it("场景音频条已到上限：拒绝，理由里点名上限与「先删一条」", () => {
    const audio = Array.from({ length: LIMITS.audioPerScene }, (_, i) => cue(`c${String(i)}`, 0, 10));
    const plan = planAudioInsertion({
      scene: { duration: 6000, audio },
      asset: { durationMs: 1000 },
      src: "https://x/y.wav",
      id: "cue-new",
    });
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.reason).toContain(String(LIMITS.audioPerScene));
    expect(plan.reason).toContain("先删一条");
  });

  it("时长未知 / 非正数：拒绝，不猜一个默认时长", () => {
    for (const durationMs of [undefined, 0, -1, Number.NaN]) {
      const plan = planAudioInsertion({
        scene: { duration: 6000, audio: [] },
        asset: { durationMs },
        src: "https://x/y.wav",
        id: "cue-1",
      });
      expect(plan.ok).toBe(false);
      if (!plan.ok) expect(plan.reason).toContain("时长未知");
    }
  });

  it("接在末尾会超出场景时长：拒绝并把两个数字都写进理由，不钳", () => {
    const plan = planAudioInsertion({
      scene: { duration: 6000, audio: [cue("a", 0, 4000)] },
      asset: { durationMs: 3000 },
      src: "https://x/y.wav",
      id: "cue-2",
    });
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.reason).toContain("7000ms");
    expect(plan.reason).toContain("6000ms");
  });
});

describe("读数", () => {
  it("时长：未知显示 —（不是 0），10 秒以上取整秒", () => {
    expect(assetDurationLabel(undefined)).toBe("—");
    expect(assetDurationLabel(0)).toBe("—");
    expect(assetDurationLabel(2500)).toBe("2.5s");
    expect(assetDurationLabel(12000)).toBe("12s");
  });

  it("体积：KB/MB 一位小数，0 显示 —", () => {
    expect(assetSizeLabel(0)).toBe("—");
    expect(assetSizeLabel(1024)).toBe("1KB");
    expect(assetSizeLabel(1536 * 1024)).toBe("1.5MB");
  });

  it("引用检查：URL 里带 /<assetId>/ 的音频条算引用，手填的外链不算", () => {
    const doc = {
      scenes: [
        {
          id: "s1",
          audio: [
            { id: "c1", src: "https://x/storage/v1/object/public/assets/p1/a1/bgm.wav" },
            { id: "c2", src: "https://x/storage/v1/object/public/assets/p1/a2/hit.wav" },
            { id: "c3", src: "https://cdn.example.com/noise.wav" },
          ],
          elements: [],
        },
      ],
    };
    expect(assetReferences(doc, "a1")).toEqual([{ sceneId: "s1", refId: "c1", label: "场景 1 的音频条" }]);
    expect(assetReferences(doc, "zzz")).toEqual([]);
  });

  /**
   * 这一组是 CAN-01c 的补洞：第一版只扫 `scene.audio[].src`，于是删一张**正在画布上用的图**
   * 不会被拦，`deleteAsset` 直接把行与对象一起删掉，作品静默裂图。
   * 判据落到具体位置（场景序号 + 类型词），因为面板就是照这句话显示给用户的。
   */
  it("引用检查覆盖图片 src 与视频 src/poster，并给出人读位置", () => {
    const doc = {
      scenes: [
        {
          id: "s1",
          audio: [],
          elements: [
            { id: "e1", type: "image", src: "https://x/storage/v1/object/public/assets/p1/a1/cover.png" },
            { id: "e2", type: "image", src: "https://x/storage/v1/object/public/assets/p1/a2/other.png" },
            { id: "e3", type: "text" },
          ],
        },
        {
          id: "s2",
          audio: [],
          elements: [
            { id: "e4", type: "video", src: "https://x/storage/v1/object/public/assets/p1/a1/clip.mp4" },
            { id: "e5", type: "video", src: "https://x/other.mp4", poster: "https://x/storage/v1/object/public/assets/p1/a1/poster.jpg" },
          ],
        },
      ],
    };
    expect(assetReferences(doc, "a1")).toEqual([
      { sceneId: "s1", refId: "e1", label: "场景 1 的图片" },
      { sceneId: "s2", refId: "e4", label: "场景 2 的视频" },
      { sceneId: "s2", refId: "e5", label: "场景 2 的视频封面" },
    ]);
    // 不按 type 白名单过滤：没有 src/poster 的元素天然落不进来
    expect(assetReferences(doc, "a3")).toEqual([]);
  });
});

describe("T38-b 装框：fitRect", () => {
  const canvas = { width: 1920, height: 1080 };

  /**
   * 这一组断言全部落到**像素**上，因为 `height` 在文档里是"× 画布宽"的相对值、不是
   * "占画布高的比例"。第一版测试只比相对数字，于是把 "height=0.8 当成铺满 80% 高" 的
   * 错读成了通过——像素上一验，1920×1080 画布里的 16:9 素材会渲染成 1536×1536 的正方形，
   * 横着溢出画布，正是 CAN-01 要防的"拉伸"。
   *
   * 这里不导 `@repo/renderer` 的 `toPixelRect`（editor 不依赖那个包，为一条测试加
   * workspace 依赖要连带改 lockfile）：下面三行与 `packages/renderer/src/geometry.ts`
   * 的口径逐字一致——位置各按各轴、**尺寸只按画布宽**。geometry 自己的换算由它包的
   * `geometry.test.ts` 盯着，这里只借它把相对值翻译成像素。
   */
  const px = (rect: { x: number; y: number; width: number; height: number }, c: { width: number; height: number }) => ({
    left: rect.x * c.width,
    top: rect.y * c.height,
    width: rect.width * c.width,
    height: rect.height * c.width,
  });

  it("同比例（16:9）：像素 1536×864，比例没变，不越界", () => {
    const rect = fitRect(1920, 1080, canvas.width, canvas.height);
    expect(rect).not.toBeNull();
    if (rect === null) return;
    const box = px(rect, canvas);
    expect(box.width).toBeCloseTo(1536, 6);
    expect(box.height).toBeCloseTo(864, 6);
    expect(box.width / box.height).toBeCloseTo(16 / 9, 9);
    expect(rect.x).toBeCloseTo(0.1, 9);
    expect(rect.y).toBeCloseTo(0.1, 9);
  });

  it("方图：像素 864×864，仍居中", () => {
    const rect = fitRect(1000, 1000, canvas.width, canvas.height);
    if (rect === null) throw new Error("方图不该被拒");
    const box = px(rect, canvas);
    expect(box.width).toBeCloseTo(864, 6);
    expect(box.height).toBeCloseTo(864, 6);
    expect(rect.x).toBeCloseTo(0.275, 6);
    expect(rect.y).toBeCloseTo(0.1, 6);
  });

  it("竖图（9:16）：高度顶满框，横向不铺开", () => {
    const rect = fitRect(1080, 1920, canvas.width, canvas.height);
    if (rect === null) throw new Error("竖图不该被拒");
    const box = px(rect, canvas);
    expect(box.height).toBeCloseTo(864, 6);
    expect(box.width).toBeCloseTo(486, 6);
    expect(box.height).toBeCloseTo(0.8 * canvas.height, 6);
  });

  it("超宽图：宽度顶满框，高度按比例收窄", () => {
    const rect = fitRect(4000, 1000, canvas.width, canvas.height);
    if (rect === null) throw new Error("超宽图不该被拒");
    const box = px(rect, canvas);
    expect(box.width).toBeCloseTo(1536, 6);
    expect(box.height).toBeCloseTo(384, 6);
    // 宽顶满框（0.8×1920=1536）后高度按 4:1 收回：1536/4 = 384px
    expect(box.height).toBeCloseTo(1536 / (4000 / 1000), 6);
  });

  it("任意画布比例下都不拉伸：像素宽高比恒等于素材宽高比", () => {
    const canvases = [
      { width: 1920, height: 1080 },
      { width: 640, height: 360 },
      { width: 1080, height: 1920 },
      { width: 1000, height: 1000 },
    ];
    const assets = [
      { w: 3000, h: 2000 },
      { w: 1080, h: 1920 },
      { w: 800, h: 800 },
    ];
    for (const c of canvases) {
      for (const a of assets) {
        const rect = fitRect(a.w, a.h, c.width, c.height);
        if (rect === null) throw new Error("不该被拒");
        const box = px(rect, c);
        expect(box.width / box.height).toBeCloseTo(a.w / a.h, 6);
        // 不越界：左右上下都留得住
        expect(box.width).toBeLessThanOrEqual(c.width + 1e-9);
        expect(box.height).toBeLessThanOrEqual(c.height + 1e-9);
        // schema 硬上限：height 是"×画布宽"的相对值，1 就是画布宽那么多像素
        expect(rect.height).toBeLessThanOrEqual(1);
        expect(rect.width).toBeLessThanOrEqual(1);
        expect(box.left).toBeGreaterThanOrEqual(-1e-9);
        expect(box.top).toBeGreaterThanOrEqual(-1e-9);
      }
    }
  });

  it("宽高有 0 / 非有限数 → null（不猜 16:9）", () => {
    expect(fitRect(0, 1080, 1920, 1080)).toBeNull();
    expect(fitRect(1920, Number.NaN, 1920, 1080)).toBeNull();
  });

  it("画布尺寸非法 → null", () => {
    expect(fitRect(1920, 1080, 0, 1080)).toBeNull();
  });

  it("极端细长的图也留得住 0.001 的下限（schema 不允许 0）", () => {
    const rect = fitRect(100000, 3, 1920, 1080);
    expect(rect).not.toBeNull();
    expect(rect?.height).toBeGreaterThanOrEqual(0.001);
  });
});

describe("T38-b 插入计划：planMediaInsertion", () => {
  const canvas = { width: 1920, height: 1080 };
  const scene = { duration: 8000, elements: [{ id: "t1", zIndex: 3 }] };

  it("图片：type=image、fit=contain、整段时长为场景全长、zIndex 压在最上层", () => {
    const plan = planMediaInsertion({
      scene,
      canvas,
      asset: { mimeType: "image/png", width: 1920, height: 1080 },
      src: "https://x/object/public/assets/p1/a1/cover.png",
      id: "img1",
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.element.type).toBe("image");
    expect(plan.element.id).toBe("img1");
    expect(plan.element.timing).toEqual({ start: 0, duration: 8000 });
    expect(plan.element.zIndex).toBe(4);
    // 元素本身必须过 schema：这里是最划算的一道断言，schema 改了会立刻红
    expect(Element.safeParse(plan.element).success).toBe(true);
  });

  it("视频：默认静音 + 不循环（否则一插入就出声，用户会以为音频条坏了）", () => {
    const plan = planMediaInsertion({
      scene,
      canvas,
      asset: { mimeType: "video/mp4", width: 1080, height: 1920 },
      src: "https://x/object/public/assets/p1/a2/clip.mp4",
      id: "v1",
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.element.type).toBe("video");
    const el = plan.element as { muted: boolean; loop: boolean; volume: number };
    expect(el.muted).toBe(true);
    expect(el.loop).toBe(false);
    expect(el.volume).toBe(1);
    expect(Element.safeParse(plan.element).success).toBe(true);
  });

  it("音频走错门：拒绝，并指到「插入当前场景」", () => {
    const plan = planMediaInsertion({
      scene,
      canvas,
      asset: { mimeType: "audio/wav", width: 0, height: 0 },
      src: "https://x/a.wav",
      id: "a1",
    });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain("插入当前场景");
  });

  it("素材没有像素尺寸：拒绝并说清怎么办（老素材）", () => {
    const plan = planMediaInsertion({
      scene,
      canvas,
      asset: { mimeType: "image/png", width: 0, height: 0 },
      src: "https://x/a.png",
      id: "i1",
    });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain("重传");
  });

  it("元素数到顶：拒绝，不静默塞进去", () => {
    const full = {
      duration: 8000,
      elements: Array.from({ length: LIMITS.elementsPerScene }, (_v, i) => ({ id: `e${String(i)}`, zIndex: 0 })),
    };
    const plan = planMediaInsertion({
      scene: full,
      canvas,
      asset: { mimeType: "image/png", width: 100, height: 100 },
      src: "https://x/a.png",
      id: "i1",
    });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain("上限");
  });
});
