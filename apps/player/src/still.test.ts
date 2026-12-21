import { describe, expect, it, vi } from "vitest";
import type { Doc } from "@repo/schema";
import {
  readStillIntent,
  renderStillBlob,
  stillFileName,
  stillLineText,
  stillPixelSize,
} from "./still.ts";

/** 只为 `renderStillBlob` 的尺寸来源：它只读 `doc.canvas` */
function fakeDoc(width: number, height: number): Doc {
  return { canvas: { width, height } } as unknown as Doc;
}

function fakeBitmap(): ImageBitmap {
  return { close: vi.fn() } as unknown as ImageBitmap;
}

describe("P-06 导出静帧", () => {
  it("只认 still=1：true / 0 / 空 / 缺省都不导", () => {
    expect(readStillIntent("?still=1")).toBe(true);
    expect(readStillIntent("?p=abc&still=1")).toBe(true);
    expect(readStillIntent("?still=true")).toBe(false);
    expect(readStillIntent("?still=0")).toBe(false);
    expect(readStillIntent("?still=")).toBe(false);
    expect(readStillIntent("")).toBe(false);
  });

  it("尺寸按画布原值取整，且至少 1px（0 宽高会让 toBlob 直接失败）", () => {
    expect(stillPixelSize({ width: 1280, height: 720 })).toEqual({ width: 1280, height: 720 });
    expect(stillPixelSize({ width: 1280.4, height: 720.6 })).toEqual({ width: 1280, height: 721 });
    expect(stillPixelSize({ width: 0.4, height: 0 })).toEqual({ width: 1, height: 1 });
  });

  it("文件名带时刻与尺寸，多张不会互相覆盖", () => {
    expect(stillFileName(0, { width: 1280, height: 720 })).toBe("still-t0-1280x720.png");
    expect(stillFileName(1234.6, { width: 640, height: 360 })).toBe("still-t1235-640x360.png");
  });

  it("渲染参数是原始分辨率：dpr 恒为 1，宽高等于画布，位图用完必须 close()", async () => {
    const bitmap = fakeBitmap();
    const render = vi.fn(async () => bitmap);
    const encode = vi.fn(async () => new Blob(["png"], { type: "image/png" }));
    const resolveFrame = () => null;

    const result = await renderStillBlob(
      { doc: fakeDoc(1280, 720), tMs: 1234, resolveFrame },
      { render, encode },
    );

    expect(render).toHaveBeenCalledTimes(1);
    const [tArg, options] = render.mock.calls[0] as unknown as [number, Record<string, unknown>];
    expect(tArg).toBe(1234);
    expect(options["width"]).toBe(1280);
    expect(options["height"]).toBe(720);
    // 关键：与设备的 devicePixelRatio 无关，否则产物尺寸随机器变
    expect(options["dpr"]).toBe(1);
    expect(options["resolveFrame"]).toBe(resolveFrame);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    expect(result.width).toBe(1280);
    expect(result.height).toBe(720);
  });

  it("编码失败也要 close()，且错误原样上抛（不留半张图、不吞异常）", async () => {
    const bitmap = fakeBitmap();
    const boom = new Error("导出静帧失败：PNG 编码没拿到数据");
    await expect(
      renderStillBlob(
        { doc: fakeDoc(640, 360), tMs: 0, resolveFrame: () => null },
        { render: async () => bitmap, encode: async () => { throw boom; } },
      ),
    ).rejects.toThrow(boom);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
  });

  it("状态行把尺寸/时刻/字节数/文件名都露出来", () => {
    const blob = new Blob(["0123456789"], { type: "image/png" });
    expect(
      stillLineText({ blob, width: 1280, height: 720, tMs: 1234, fileName: "still-t1234-1280x720.png" }),
    ).toBe("still=1280x720 t=1234 bytes=10 file=still-t1234-1280x720.png");
  });
});
