/**
 * `CAN-01` 拖拽载荷的编解码（纯函数）。
 *
 * 这一层的价值全在**拒绝**上：拖拽数据是跨进程/跨页面字符串，可能来自旧版本页面、
 * 别的标签页、或手写测试。坏数据必须变成 `null` 由调用方说人话，而不是猜一个默认值
 * 让下游报"这条素材没有像素尺寸"——那个错误会嫁给用户。
 */
import { describe, expect, it } from "vitest";
import {
  ASSET_DRAG_TYPE,
  decodeAssetDragPayload,
  encodeAssetDragPayload,
  toAssetMediaLike,
  type AssetDragPayload,
} from "./asset-drop.ts";

const payload: AssetDragPayload = {
  id: "a1",
  fileName: "big.png",
  mimeType: "image/png",
  width: 3000,
  height: 2000,
};

describe("CAN-01 拖拽载荷", () => {
  it("MIME 是自定义类型，不是 text/plain（否则桌面拖文件会被当成本库素材）", () => {
    expect(ASSET_DRAG_TYPE).toBe("application/x-visual-editor-asset");
  });

  it("编码再解码是恒等", () => {
    expect(decodeAssetDragPayload(encodeAssetDragPayload(payload))).toEqual(payload);
  });

  it("空串 → null（没写载荷的拖拽，不理）", () => {
    expect(decodeAssetDragPayload("")).toBeNull();
  });

  it("坏 JSON → null，不抛", () => {
    expect(decodeAssetDragPayload("{不是 JSON")).toBeNull();
    expect(decodeAssetDragPayload("[]")).toBeNull();
    expect(decodeAssetDragPayload("null")).toBeNull();
    expect(decodeAssetDragPayload("\"a1\"")).toBeNull();
  });

  it("缺字段 / 类型不对 → null（含宽度写成字符串这种常见错）", () => {
    expect(decodeAssetDragPayload(JSON.stringify({ ...payload, id: "" }))).toBeNull();
    expect(decodeAssetDragPayload(JSON.stringify({ ...payload, fileName: undefined }))).toBeNull();
    expect(decodeAssetDragPayload(JSON.stringify({ ...payload, mimeType: 3 }))).toBeNull();
    expect(decodeAssetDragPayload(JSON.stringify({ ...payload, width: "3000" }))).toBeNull();
    expect(decodeAssetDragPayload(JSON.stringify({ ...payload, height: Number.NaN }))).toBeNull();
    expect(decodeAssetDragPayload(JSON.stringify({ ...payload, width: -1 }))).toBeNull();
  });

  it("宽高为 0 仍然是合法载荷：拒绝的理由由装框那层给（它知道画布多大）", () => {
    const zero = decodeAssetDragPayload(JSON.stringify({ ...payload, width: 0, height: 0 }));
    expect(zero).not.toBeNull();
    expect(zero?.width).toBe(0);
  });

  it("转成装框输入时不带 id/文件名（几何只认类型和宽高）", () => {
    expect(toAssetMediaLike(payload)).toEqual({ mimeType: "image/png", width: 3000, height: 2000 });
  });
});
