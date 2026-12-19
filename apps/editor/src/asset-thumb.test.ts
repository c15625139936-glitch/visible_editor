/**
 * 缩略图（`T38-a`）的纯逻辑用例。jsdom 里没有 `createImageBitmap`、也没有真的解码器，
 * 所以这里**只测能脱离浏览器验证的部分**：尺寸算法、类型判定、以及"失败必须返回 null"。
 *
 * 真图片/真视频能出图这件事只能靠人在真浏览器里点一次（`T38-b` 的手动验收里做），
 * 在 jsdom 里造假只会得到"看起来通过"的假绿。
 */
import { describe, expect, it } from "vitest";
import {
  THUMB_MAX_EDGE,
  isThumbnailable,
  makeThumbnail,
  thumbSize,
} from "./asset-thumb.ts";

describe("thumbSize：等比缩到最长边", () => {
  it("横图：长边压到 320，短边等比", () => {
    expect(thumbSize(1920, 1080)).toEqual({ width: 320, height: 180 });
  });

  it("竖图：高的那边压到 320", () => {
    expect(thumbSize(1080, 1920)).toEqual({ width: 180, height: 320 });
  });

  it("比上限还小的图不放大（放大只会糊）", () => {
    expect(thumbSize(100, 80)).toEqual({ width: 100, height: 80 });
  });

  it("极端细长也至少留 1 像素（0 会让 canvas 编不出码）", () => {
    const size = thumbSize(4000, 3);
    expect(size?.width).toBe(THUMB_MAX_EDGE);
    expect(size?.height).toBe(1);
  });

  it("0 / 负数 / NaN / 非有限数一律 null（失败点不往下游漂）", () => {
    expect(thumbSize(0, 100)).toBeNull();
    expect(thumbSize(100, 0)).toBeNull();
    expect(thumbSize(-10, 100)).toBeNull();
    expect(thumbSize(Number.NaN, 100)).toBeNull();
    expect(thumbSize(Number.POSITIVE_INFINITY, 100)).toBeNull();
  });

  it("maxEdge 非正数时 null（配置写错要立刻暴露，而不是返回原尺寸）", () => {
    expect(thumbSize(100, 100, 0)).toBeNull();
  });
});

describe("isThumbnailable：只有图片和视频要缩略图", () => {
  it("图片 / 视频要", () => {
    expect(isThumbnailable("image/png")).toBe(true);
    expect(isThumbnailable("image/heic")).toBe(true);
    expect(isThumbnailable("video/mp4")).toBe(true);
    expect(isThumbnailable("video/quicktime")).toBe(true);
  });

  it("音频不要（没有画面，画出来是黑块）", () => {
    expect(isThumbnailable("audio/wav")).toBe(false);
    expect(isThumbnailable("")).toBe(false);
  });
});

describe("makeThumbnail：任何失败都是 null，绝不抛", () => {
  const file = (name: string, type: string): File => new File(["x"], name, { type });

  it("音频直接返回 null（连解码都不试）", async () => {
    await expect(makeThumbnail(file("bgm.wav", "audio/wav"))).resolves.toBeNull();
  });

  it("图片在 jsdom（没有 createImageBitmap）里返回 null", async () => {
    expect(typeof createImageBitmap).not.toBe("function");
    await expect(makeThumbnail(file("cover.png", "image/png"))).resolves.toBeNull();
  });

  it("视频解码不出帧时按超时返回 null，不会把上传挂住", async () => {
    const started = Date.now();
    await expect(makeThumbnail(file("clip.mp4", "video/mp4"), 20)).resolves.toBeNull();
    // 超时是上限不是承诺：这里只验证"它确实会结束"
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
