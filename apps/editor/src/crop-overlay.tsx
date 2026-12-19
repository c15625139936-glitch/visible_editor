/**
 * 框内裁剪浮层（T52，PRD E-02「框内裁剪」）。
 *
 * 只画在**当前选中元素**的框上：拖出一块矩形就是"只看这块"，点「应用」才落库，
 * 点「取消」原样退出。之所以要浮层而不是直接改图：裁剪是破坏性操作，
 * 用户需要一个"还没确定"的中间态，而撤销一次只回滚一条命令。
 *
 * 放在 apps/editor 而不是 editor-ui/canvas：这里画的是**编辑器自己的外壳**（按钮、压暗、
 * 虚线），而那个目录的门禁明令不许出现样式声明（"绘制属于 renderer"）。
 *
 * 坐标口径（与 editor-ui 的 canvas/crop.ts 一致）：指针位置除以本浮层的 `getBoundingClientRect()`
 * 就是 0–1 的**可见区归一化**坐标。这样与画布缩放倍率、元素旋转都无关——
 * 旋转元素时外接框偏大，用户看到的选区会比实际略偏，这一点是已知限制（见 docs）。
 *
 * 浮层挂 `pointer-events: auto` 且盖住整个元素框：编辑裁剪时不再让下层元素被拖动，
 * 否则"想划选区"会变成"把元素拖走"。
 */
import { useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import type { CropRect } from "@repo/schema";
import { cropFromCorners, FULL_PICK, pickToPercent, type CropPick } from "@repo/editor-ui";

/** 元素框在画布上的像素矩形（与 renderer 的 PixelRect 同形，但不引它的包） */
interface PixelRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
}

/** 指针在可见区里的位置（0–1） */
interface Point {
  readonly x: number;
  readonly y: number;
}

const LINE = "#F0612E";

export interface CropOverlayProps {
  /** 元素在画布上的像素矩形（未旋转的盒子） */
  rect: PixelRect;
  /** 当前文档里的裁剪窗口，用于显示"已经裁过"的状态 */
  crop: CropRect | undefined;
  /**
   * 拖出的选区（可见区归一化）；`null` 表示还在拖/还没拖。
   * 受控：浮层不自己存结果，宿主决定应用哪一块。
   */
  pick: CropPick | null;
  onPick: (pick: CropPick) => void;
  /** 应用：把 pick 复合进现有 crop 并落库 */
  onApply: () => void;
  /** 取消：什么都不改，退出裁剪态 */
  onCancel: () => void;
  /** 重置：删掉 crop 字段（回到整图），不退出裁剪态 */
  onReset: () => void;
  /** 显示倍率：线宽与按钮尺寸的补偿，与 SelectionBox 同一口径 */
  scale: number;
}

export function CropOverlay(props: CropOverlayProps): ReactNode {
  const { rect, crop, pick, onPick, onApply, onCancel, onReset, scale } = props;
  const anchorRef = useRef<Point | null>(null);
  const [dragging, setDragging] = useState(false);

  function pointOf(event: ReactPointerEvent<HTMLDivElement>): Point | null {
    const node = event.currentTarget;
    const r = node.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return {
      x: (event.clientX - r.left) / r.width,
      y: (event.clientY - r.top) / r.height,
    };
  }

  function down(event: ReactPointerEvent<HTMLDivElement>): void {
    // 裁剪态下这里只做选区，不传下去给画布（否则会起拖元素或取消选中）
    event.stopPropagation();
    event.preventDefault();
    const point = pointOf(event);
    if (point === null) return;
    anchorRef.current = point;
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    onPick(cropFromCorners(point, point));
  }

  function move(event: ReactPointerEvent<HTMLDivElement>): void {
    const anchor = anchorRef.current;
    if (anchor === null) return;
    event.stopPropagation();
    const point = pointOf(event);
    if (point === null) return;
    onPick(cropFromCorners(anchor, point));
  }

  function up(event: ReactPointerEvent<HTMLDivElement>): void {
    if (anchorRef.current === null) return;
    event.stopPropagation();
    const point = pointOf(event);
    if (point !== null) onPick(cropFromCorners(anchorRef.current, point));
    anchorRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  const overlayStyle: CSSProperties = {
    position: "absolute",
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    transform: rect.rotation === 0 ? undefined : `rotate(${String(rect.rotation)}deg)`,
    transformOrigin: "center",
    cursor: "crosshair",
    touchAction: "none",
    // 半透明压暗 + 一圈描边：让"这块是元素范围"一眼可见
    background: "rgba(0, 0, 0, 0.35)",
    outline: `${String(1 / scale)}px dashed ${LINE}`,
    outlineOffset: 0,
  };

  const shown = pick ?? FULL_PICK;
  const region = pickToPercent(shown);

  // 按钮条挂在选区下方；选区贴底时翻到上方，别被画布外沿吃掉
  const below = shown.y + shown.height < 0.8;
  const barStyle: CSSProperties = {
    position: "absolute",
    left: region.left,
    ...(below ? { top: `calc(${region.top} + ${region.height} + 8px)` } : {}),
    ...(below ? {} : { bottom: `calc(100% - ${region.top} + 8px)` }),
    display: "flex",
    gap: "4px",
    pointerEvents: "auto",
    zIndex: 2,
    fontFamily: "inherit",
    fontSize: "11px",
  };

  const buttonStyle: CSSProperties = {
    border: "var(--border-width) solid var(--color-border)",
    borderRadius: "4px",
    padding: "2px 8px",
    background: "var(--color-surface, #FFFFFF)",
    color: "inherit",
    font: "inherit",
    cursor: "pointer",
    whiteSpace: "nowrap",
  };

  return (
    <div
      data-role="crop-overlay"
      data-dragging={dragging ? "true" : "false"}
      style={overlayStyle}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      <div
        data-role="crop-rect"
        style={{
          position: "absolute",
          left: region.left,
          top: region.top,
          width: region.width,
          height: region.height,
          // 选区内"擦掉压暗"，看得见图本身
          background: "transparent",
          boxShadow: `0 0 0 9999px rgba(0, 0, 0, 0.35)`,
          outline: `${String(2 / scale)}px solid ${LINE}`,
          pointerEvents: "none",
        }}
      />
      <div data-role="crop-bar" style={barStyle}>
        <button type="button" data-role="crop-apply" style={buttonStyle} onClick={onApply}>
          应用裁剪
        </button>
        <button type="button" data-role="crop-reset" style={buttonStyle} onClick={onReset}>
          重置
        </button>
        <button type="button" data-role="crop-cancel" style={buttonStyle} onClick={onCancel}>
          取消
        </button>
      </div>
      {crop === undefined ? null : (
        <div
          data-role="crop-hint"
          style={{
            position: "absolute",
            left: 0,
            top: "-18px",
            fontSize: "10px",
            color: LINE,
            whiteSpace: "nowrap",
          }}
        >
          已裁剪（在可见区内再拖一刀会继续往里裁）
        </div>
      )}
    </div>
  );
}
