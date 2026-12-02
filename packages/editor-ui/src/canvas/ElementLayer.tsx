/**
 * 元素交互层（T19）。
 *
 * 职责边界（01 第 6 节、30 号规则）：**绘制全委托**。
 * 一层 `<SceneRenderer>` 负责把元素画出来（与播放页、导出共用同一棵树），
 * 本文件只在它上面盖一层透明容器接管命中与拖动，再给选中元素套一个 SelectionBox。
 * 因此这里没有、也不许有第二套元素绘制：几何一律走 `toPixelRect`，
 * 容器除了摆位不带任何元素样式。
 *
 * 时间不在这里求：`snapshot` 由宿主用 `resolveScene(scene, localT)` 备好传进来，
 * 本层只读它的 `visible` 与 `element`，不持有 moment / clock。
 *
 * 缩放只发生一次：本层设计为挂在 `<Viewport>` 的画布面里面，
 * 所以**不给 `<SceneRenderer>` 传 `scale`**——它自己会再乘一次 `transform: scale()`，
 * 两层叠起来元素就会跑偏。本层的 `scale` 只服务两件事：
 * 把屏幕位移换算成相对增量（hit-test），以及选中框的线宽补偿。
 */
import { useRef } from "react";
import type { PointerEvent as ReactPointerEvent, CSSProperties, ReactNode } from "react";
import type { Canvas, Scene } from "@repo/schema";
import { SceneRenderer, toPixelRect, type PixelRect, type RenderSnapshot } from "@repo/renderer";
import { SelectionBox } from "./SelectionBox";
import {
  beginDrag,
  dragStep,
  type CanvasMetrics,
  type DragAnchor,
  type RelativeDelta,
} from "./hit-test";

export interface ElementLayerProps {
  scene: Scene;
  /** 宿主求好的画面状态（含不可见元素），本层不自己求时间 */
  snapshot: RenderSnapshot;
  /** 文档里的画布：尺寸与换算基准唯一来源 */
  canvas: Canvas;
  /** 显示倍率（屏幕 px / 画布 px），仅用于增量换算与线宽补偿 */
  scale: number;
  /** 当前选中的元素 id；不在可见集合里就不画选中框 */
  selectedId?: string | null | undefined;
  /** pointerdown 命中：宿主据此改选中态 */
  onSelect?: ((id: string) => void) | undefined;
  /** 拖动增量（相对值）；不给回调就不启动拖动 */
  onTransformChange?: ((id: string, delta: RelativeDelta) => void) | undefined;
  /** 素材地址解析，原样透传给 `<SceneRenderer>` */
  resolveAsset?: ((url: string) => string) | undefined;
}

/** 一次进行中的拖动：拖的是哪个元素 + 上一个采样点 */
interface DragState {
  id: string;
  anchor: DragAnchor;
}

/** 可见元素与它的像素矩形（顺序即 snapshot 顺序，不重排） */
interface PlacedElement {
  id: string;
  rect: PixelRect;
}

function hitStyle(rect: PixelRect): CSSProperties {
  return {
    position: "absolute",
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    // 与 SceneRenderer 的元素框用同一份 rect 与同一个旋转中心，盒子才对得上画面
    transform: rect.rotation === 0 ? undefined : `rotate(${String(rect.rotation)}deg)`,
    transformOrigin: "center",
    // 指针捕获期间别让浏览器把拖动手势当成页面滚动
    touchAction: "none",
  };
}

export function ElementLayer(props: ElementLayerProps): ReactNode {
  const { scene, snapshot, canvas, scale, selectedId, onSelect, onTransformChange, resolveAsset } =
    props;

  const metrics: CanvasMetrics = { canvasW: canvas.width, canvasH: canvas.height, scale };
  const dragRef = useRef<DragState | null>(null);

  // 顺序 = snapshot.elements 的顺序（engine 已按 zIndex 稳定排过），这里只过滤可见、不再排序
  const placed: PlacedElement[] = snapshot.elements
    .filter((resolved) => resolved.visible)
    .map((resolved) => ({
      id: resolved.element.id,
      rect: toPixelRect(resolved.element.transform, canvas),
    }));

  const selected =
    selectedId === null || selectedId === undefined
      ? undefined
      : placed.find((item) => item.id === selectedId);

  function handlePointerDown(
    event: ReactPointerEvent<HTMLDivElement>,
    id: string,
    draggable: boolean,
  ): void {
    // 编辑态的拖动不该顺带选中文字或触发原生拖放
    event.preventDefault();
    onSelect?.(id);
    if (!draggable) return;
    // 捕获后 pointermove / pointerup 都回到这个容器，指针甩出元素外也不会断
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { id, anchor: beginDrag(event.clientX, event.clientY) };
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>): void {
    const drag = dragRef.current;
    const change = onTransformChange;
    if (drag === null || change === undefined) return;
    const step = dragStep(drag.anchor, event.clientX, event.clientY, metrics);
    dragRef.current = { id: drag.id, anchor: step.anchor };
    change(drag.id, step.delta);
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>): void {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
  }

  const layerStyle: CSSProperties = {
    position: "relative",
    width: canvas.width,
    height: canvas.height,
  };

  return (
    <div data-role="ui-element-layer" className="ui-element-layer" style={layerStyle}>
      {/* 唯一的绘制处：不传 scale，缩放由外层视口的 transform 承担 */}
      <SceneRenderer scene={scene} snapshot={snapshot} canvas={canvas} resolveAsset={resolveAsset} />
      {placed.map((item) => (
        <div
          key={item.id}
          data-role="ui-element-hit"
          data-element-id={item.id}
          style={hitStyle(item.rect)}
          onPointerDown={(event) => {
            handlePointerDown(event, item.id, onTransformChange !== undefined);
          }}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        />
      ))}
      {selected === undefined ? null : <SelectionBox rect={selected.rect} scale={scale} />}
    </div>
  );
}
