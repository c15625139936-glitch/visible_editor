/**
 * 坐标换算用例（X05 验收）：三档画布下坐标落点误差 < 0.5px。
 *
 * 关键性质有两条，都来自修正后的换算基准：
 * - 位置按各轴铺满画布（x 乘宽、y 乘高）；
 * - 尺寸只按画布宽取等比（width / height 都乘宽），因此换比例不换形状。
 */
import { describe, expect, it } from "vitest";
import type { Canvas, Transform } from "@repo/schema";
import { toPixelRect } from "./geometry";

function makeCanvas(width: number, height: number): Canvas {
  return { width, height, background: "#FFFFFF", fps: 30 };
}

function makeTransform(values: {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
}): Transform {
  return { ...values, rotation: values.rotation ?? 0 };
}

const landscape = makeCanvas(1920, 1080);
const portrait = makeCanvas(1080, 1920);
const uhd = makeCanvas(3840, 2160);

describe("toPixelRect", () => {
  it("1920×1080 左上角 0.5 方块 → 960×960 像素", () => {
    const rect = toPixelRect(
      makeTransform({ x: 0, y: 0, width: 0.5, height: 0.5 }),
      landscape,
    );
    expect(rect.left).toBe(0);
    expect(rect.top).toBe(0);
    expect(rect.width).toBe(960);
    expect(rect.height).toBe(960);
  });

  it("同一 transform 换到 1080×1920 竖屏 → 尺寸随宽缩放为 540×540，形状不变", () => {
    const rect = toPixelRect(
      makeTransform({ x: 0, y: 0, width: 0.5, height: 0.5 }),
      portrait,
    );
    expect(rect.left).toBe(0);
    expect(rect.top).toBe(0);
    expect(rect.width).toBe(540);
    expect(rect.height).toBe(540);
  });

  it("画布中心 0.2 方块 → left 960 / top 540（y 按画布高）而尺寸仍按画布宽", () => {
    const rect = toPixelRect(
      makeTransform({ x: 0.5, y: 0.5, width: 0.2, height: 0.2 }),
      landscape,
    );
    expect(rect.left).toBe(960);
    expect(rect.top).toBe(540);
    expect(rect.width).toBe(384);
    expect(rect.height).toBe(384);
  });

  it("4K 导出档的每个输出恰为 1080p 的 2 倍（误差 < 0.5px）", () => {
    // 取一组不能整除的相对值，确保断言测的是换算而不是巧合的整数
    const transform = makeTransform({ x: 1 / 3, y: 0.25, width: 0.7, height: 0.13 });
    const base = toPixelRect(transform, landscape);
    const scaled = toPixelRect(transform, uhd);

    expect(Math.abs(scaled.left - base.left * 2)).toBeLessThan(0.5);
    expect(Math.abs(scaled.top - base.top * 2)).toBeLessThan(0.5);
    expect(Math.abs(scaled.width - base.width * 2)).toBeLessThan(0.5);
    expect(Math.abs(scaled.height - base.height * 2)).toBeLessThan(0.5);
    expect(scaled.rotation).toBe(base.rotation);
  });

  it("rotation 原样透传，不参与任何矩形计算", () => {
    const withRotation = toPixelRect(
      makeTransform({ x: 0.25, y: 0.25, width: 0.2, height: 0.2, rotation: 45 }),
      landscape,
    );
    const withoutRotation = toPixelRect(
      makeTransform({ x: 0.25, y: 0.25, width: 0.2, height: 0.2, rotation: 0 }),
      landscape,
    );

    expect(withRotation.rotation).toBe(45);
    expect(withoutRotation.rotation).toBe(0);
    // 旋转绕元素中心进行，矩形本身不动
    expect(withRotation.left).toBe(withoutRotation.left);
    expect(withRotation.top).toBe(withoutRotation.top);
    expect(withRotation.width).toBe(withoutRotation.width);
    expect(withRotation.height).toBe(withoutRotation.height);
  });
});
