import { afterEach, describe, expect, it, vi } from "vitest";
import type { Canvas, Scene } from "@repo/schema";
import type { FrameTarget, PaintInput } from "./renderToCanvas";
import { renderFrameAt, setPaintFrameForTests } from "./renderToCanvas";

const canvas: Canvas = { width: 640, height: 360, background: "#FFFFFF", fps: 30 };

const scene: Scene = {
  id: "s1",
  name: "S1",
  duration: 1000,
  background: "#FFFFFF",
  elements: [],
  audio: [],
  animations: [],
};

const target: FrameTarget = { scene, snapshot: { localT: 0, elements: [] } };

function fakeBitmap(): ImageBitmap {
  return { width: 640, height: 360, close: () => {} } as unknown as ImageBitmap;
}

afterEach(() => {
  setPaintFrameForTests(null);
});

describe("renderFrameAt（T39-b2 单帧）", () => {
  it("求不出帧时画空帧，尺寸与 dpr 原样透传", async () => {
    const paint = vi.fn(async (_input: PaintInput) => fakeBitmap());
    setPaintFrameForTests(paint);
    const bitmap = await renderFrameAt(120, {
      canvas,
      width: 640,
      height: 360,
      dpr: 2,
      resolveFrame: () => null,
    });
    expect(bitmap).toBeTruthy();
    const input = paint.mock.calls[0]?.[0];
    expect(input?.width).toBe(640);
    expect(input?.height).toBe(360);
    expect(input?.dpr).toBe(2);
    expect(input?.markup).toContain('data-role="empty-frame"');
  });

  it("求到帧时走 SceneRenderer 标记，不走空帧", async () => {
    const paint = vi.fn(async (_input: PaintInput) => fakeBitmap());
    setPaintFrameForTests(paint);
    const seen: number[] = [];
    await renderFrameAt(500, {
      canvas,
      width: 320,
      height: 180,
      dpr: 1,
      resolveFrame: (t) => {
        seen.push(t);
        return target;
      },
    });
    expect(seen).toEqual([500]);
    const input = paint.mock.calls[0]?.[0];
    expect(input?.markup).not.toContain("empty-frame");
    expect(input?.width).toBe(320);
    expect(input?.markup).toContain("width:320px");
  });

  it("t 不是非负整数毫秒 → 抛错而不是画错帧", async () => {
    await expect(
      renderFrameAt(1.5, { canvas, width: 640, height: 360, dpr: 1, resolveFrame: () => target }),
    ).rejects.toThrow(/整数毫秒/);
    await expect(
      renderFrameAt(-1, { canvas, width: 640, height: 360, dpr: 1, resolveFrame: () => target }),
    ).rejects.toThrow(/整数毫秒/);
  });
});
