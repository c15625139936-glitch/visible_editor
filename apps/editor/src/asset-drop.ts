/**
 * 素材库 → 画布拖拽的载荷编解码（`CAN-01`）。
 *
 * 只做一件事：把"拖的是哪条素材"编码成字符串、再解回来。**几何一律不在这里算**——
 * 落点/缩放全部复用 `asset-insert.ts` 的 `planMediaInsertion`（与「插入画布」按钮同一套
 * 口径：80% 装框、居中、contain）。两条入口共用一份几何，才不会出现"拖进去的和点进去的
 * 大小不一样"这种没人能解释的差异。
 *
 * 为什么用自定义 MIME 而不是 `text/plain`：从桌面直接拖一个 png 进画布时，浏览器给的是
 * 裸文件（`Files`），没有素材 id。那种情况下写进 doc 的 `src` 会是一个 `blob:` 临时地址，
 * 刷新即失效。只认自家 MIME，等于**只有库里已有的素材能拖进来**，`src` 永远是长期公开地址。
 */
import type { AssetMediaLike } from "./asset-insert.ts";

/** 拖拽载荷的 MIME：`application/x-` 前缀是自定义类型的惯例，浏览器不会当成文件 */
export const ASSET_DRAG_TYPE = "application/x-visual-editor-asset";

/**
 * 拖动中携带的素材信息。
 *
 * `width/height` 必须带上：画布侧要立刻知道素材比例（`planMediaInsertion` 的输入），
 * 而拖拽期间不能异步去查库——`drop` 之后才发请求会错过手势，用户看到的是"掉了没反应"。
 */
export type AssetDragPayload = {
  readonly id: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly width: number;
  readonly height: number;
};

export function encodeAssetDragPayload(payload: AssetDragPayload): string {
  return JSON.stringify(payload);
}

/**
 * 解回载荷。**坏数据一律 `null`，不抛异常、不猜默认值**：
 * 拖拽数据可能来自旧版本页面、别的标签页、或者被测试工具手写。猜一个 `width=0` 会让
 * `planMediaInsertion` 报"没有像素尺寸"，那个错误会嫁给用户（"这条素材坏了"），
 * 而真正的原因是载荷不对——所以这里给的是"拖拽数据不完整"，由调用方原样展示。
 */
export function decodeAssetDragPayload(raw: string): AssetDragPayload | null {
  if (raw === "") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  const id = record["id"];
  const fileName = record["fileName"];
  const mimeType = record["mimeType"];
  const width = record["width"];
  const height = record["height"];
  if (typeof id !== "string" || id === "") return null;
  if (typeof fileName !== "string" || fileName === "") return null;
  if (typeof mimeType !== "string" || mimeType === "") return null;
  if (typeof width !== "number" || !Number.isFinite(width) || width < 0) return null;
  if (typeof height !== "number" || !Number.isFinite(height) || height < 0) return null;
  return { id, fileName, mimeType, width, height };
}

/** 载荷 → `planMediaInsertion` 要的最小素材形状（`durationMs` 不参与装框，不传） */
export function toAssetMediaLike(payload: AssetDragPayload): AssetMediaLike {
  return { mimeType: payload.mimeType, width: payload.width, height: payload.height };
}
