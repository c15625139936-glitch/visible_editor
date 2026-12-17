/**
 * CAN-01b：素材 → 音频条的计划层用例。纯函数，不起 React、不连库。
 *
 * 重点不在"能插"（那是显然的），而在三个**必须拒绝**的场合：
 * 满了不静默替换、时长未知不猜值、越界不钳到末尾。这三条一旦退化成"尽力而为"，
 * 用户看到的是"插进去了"，听到的是"少了半截"或"没声音"。
 */
import { describe, expect, it } from "vitest";
import { LIMITS } from "@repo/schema";
import { assetDurationLabel, assetReferences, assetSizeLabel, insertionStartMs, planAudioInsertion } from "./asset-insert.ts";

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
        },
      ],
    };
    expect(assetReferences(doc, "a1")).toEqual([{ sceneId: "s1", cueId: "c1" }]);
    expect(assetReferences(doc, "zzz")).toEqual([]);
  });
});
