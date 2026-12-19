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
 *
 * 锁定（`locked`）在这一层拦（具体规则在 `drag-state.ts`）：它是文档字段，
 * 面板与宿主都不拦元素位移，而拖动是唯一能改坐标的手势——
 * 不拦就会静默改数据并落盘（CHG-023）。
 * 拦的只是起拖：命中、选中、光标、外观一律照旧，锁拦「改」不拦「选」。
 */
import { useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, CSSProperties, ReactNode } from "react";
import { getElementSpec } from "@repo/element-spec";
import type { Canvas, Scene } from "@repo/schema";
import { SceneRenderer, toPixelRect, type PixelRect, type RenderSnapshot } from "@repo/renderer";
import { SelectionBox, type ResizeDragPayload, type RotateDragPayload } from "./SelectionBox";
import {
  lockAspect,
  resizeRotatedRect,
  resizeRect,
  snapResizeEdges,
  type HandleAnchor,
  type ResizeRect,
} from "./resize";
import { SNAP_THRESHOLD_REL } from "./snap";
import { snapAngle, snapOrthogonal } from "./rotate";
import type { CanvasMetrics, RelativeDelta } from "./hit-test";
import {
  pointerDownOnElement,
  pointerMoveWithDrag,
  pointerUpFromDrag,
  type DragState,
  type PointerHost,
} from "./drag-state";

/** 旋转手柄的步进：按住 Shift 才吸附 */
const ROTATE_SNAP_STEP = 15;

/** 正交吸附的正负容差（度）：不按 Shift 时先试钉 0/90/180/270 */
const ROTATE_ORTHO_TOLERANCE_DEG = 3;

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
  /** pointerdown 命中：宿主据此改选中态（锁定的元素照样会回调） */
  onSelect?: ((id: string) => void) | undefined;
  /** 拖动增量（相对值）；不给回调就不启动拖动，锁定的元素给也不启 */
  onTransformChange?: ((id: string, delta: RelativeDelta) => void) | undefined;
  /** 旋转手柄松手：一次写入 transform.rotation（落盘归宿主） */
  onRotateEnd?: ((id: string, rotationDeg: number) => void) | undefined;
  /** 缩放手柄松手：一次写入四条 transform 字段（落盘归宿主） */
  onResizeEnd?: ((id: string, rect: ResizeRect) => void) | undefined;
  /** 素材地址解析，原样透传给 `<SceneRenderer>` */
  resolveAsset?: ((url: string) => string) | undefined;
}

/** 可见元素与它的像素矩形（顺序即 snapshot 顺序，不重排） */
interface PlacedElement {
  id: string;
  rect: PixelRect;
  /** 从文档带过来：true 就不起拖（交给状态机判） */
  locked: boolean;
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
  const { onResizeEnd, onRotateEnd } = props;

  const metrics: CanvasMetrics = { canvasW: canvas.width, canvasH: canvas.height, scale };
  const dragRef = useRef<DragState | null>(null);

  // 缩放拖拽只活在控件层：走全程也不写文档，松手才交一条相对矩形给宿主
  //
  // 单位一律是**画布 px**：toPixelRect 的契约是 left=x·W、top=y·H、width·W、height·W，
  // 纵向位置与纵向尺寸基准不同（W≠H 时 1 单位 y ≠ 1 单位 h）。换到 px 后指针的
  // dx/dy 对「位置」和「尺寸」是同一把尺子，边框才会真的跟着指针走。
  const [preview, setPreview] = useState<{ id: string; rect: PixelRect } | null>(null);
  const resizeStartRef = useRef<{ id: string; anchor: HandleAnchor; rect: ResizeRect } | null>(null);

  // 旋转只在选中框上预览：元素本体不动，松手才落一条 rotation（T16-e2）
  const [previewRotation, setPreviewRotation] = useState<{ id: string; deg: number } | null>(null);

  function applyRotate(payload: RotateDragPayload): void {
    if (selectedId === null || selectedId === undefined) return;
    const element = scene.elements.find((item) => item.id === selectedId);
    if (element === undefined || element.locked) return;
    // Shift = 15° 步进；否则先试正交吸附（±3° 钉住），都不中就自由角度
    const deg =
      payload.shiftKey === true
        ? snapAngle(payload.rotation, ROTATE_SNAP_STEP, true)
        : snapOrthogonal(payload.rotation, ROTATE_ORTHO_TOLERANCE_DEG);
    if (payload.phase === "end") {
      setPreviewRotation(null);
      onRotateEnd?.(selectedId, deg);
      return;
    }
    setPreviewRotation({ id: selectedId, deg });
  }

  function toCanvasPx(transform: { x: number; y: number; width: number; height: number }): ResizeRect {
    return {
      x: transform.x * canvas.width,
      y: transform.y * canvas.height,
      width: transform.width * canvas.width,
      height: transform.height * canvas.width,
    };
  }

  function applyResize(payload: ResizeDragPayload): void {
    if (selectedId === null || selectedId === undefined) return;
    const element = scene.elements.find((item) => item.id === selectedId);
    if (element === undefined || element.locked) return;

    let start = resizeStartRef.current;
    if (start === null || start.id !== selectedId) {
      start = { id: selectedId, anchor: payload.anchor, rect: toCanvasPx(element.transform) };
      resizeStartRef.current = start;
    }

    const dx = payload.dxPx / scale;
    const dy = payload.dyPx / scale;
    const minSize = canvas.width * 0.02;
    const rotation = element.transform.rotation;
    // T51：图片角手柄默认保持比例，Shift 解锁。边手柄不锁——拖边本来就是要拉伸。
    // 比例只在起拖那一刻取一次（start.rect），拖到一半改宽高不会让比例漂移。
    const aspectLocked =
      getElementSpec(element.type)?.capabilities.aspectLock === true &&
      payload.shiftKey !== true &&
      start.anchor.fx !== 0.5 &&
      start.anchor.fy !== 0.5;
    const aspect = aspectLocked ? start.rect.width / start.rect.height : undefined;
    // 旋转元素走绕中心、保对角的换算；轴对齐吸附对旋转框不成立，这一刀先关掉
    const candidate =
      rotation === 0
        ? resizeRect(start.rect, start.anchor, dx, dy, { minSize, aspect })
        : resizeRotatedRect(start.rect, start.anchor, dx, dy, rotation, { minSize, aspect });
    const others = scene.elements
      .filter((item) => item.id !== selectedId)
      .map((item) => toCanvasPx(item.transform));
    const snapped =
      rotation === 0
        ? snapResizeEdges(candidate, start.anchor, others, SNAP_THRESHOLD_REL * canvas.width, {
            enabled: payload.altKey !== true,
            bounds: { x: [0, canvas.width], y: [0, canvas.height] },
          })
        : { rect: candidate, guides: { x: [], y: [] } };
    // 吸附改的是单边，改完必然破比例。吸上的那条边说了算，另一边按比例跟过去——
    // 否则会出"参考线亮了但形状变了"的假象。两轴同时吸上时以宽度为准。
    const finalRect =
      aspect === undefined
        ? snapped.rect
        : snapped.guides.x.length > 0
          ? lockAspect(snapped.rect, start.anchor, aspect, "width", { minSize })
          : snapped.guides.y.length > 0
            ? lockAspect(snapped.rect, start.anchor, aspect, "height", { minSize })
            : snapped.rect;
    setPreview({
      id: selectedId,
      rect: {
        left: finalRect.x,
        top: finalRect.y,
        width: finalRect.width,
        height: finalRect.height,
        rotation: element.transform.rotation,
      },
    });

    if (payload.phase === "end") {
      resizeStartRef.current = null;
      setPreview(null);
      onResizeEnd?.(selectedId, {
        x: finalRect.x / canvas.width,
        y: finalRect.y / canvas.height,
        width: finalRect.width / canvas.width,
        height: finalRect.height / canvas.width,
      });
    }
  }

  // 顺序 = snapshot.elements 的顺序（engine 已按 zIndex 稳定排过），这里只过滤可见、不再排序
  const placed: PlacedElement[] = snapshot.elements
    .filter((resolved) => resolved.visible)
    .map((resolved) => ({
      id: resolved.element.id,
      rect: toPixelRect(resolved.element.transform, canvas),
      locked: resolved.element.locked,
    }));

  const selected =
    selectedId === null || selectedId === undefined
      ? undefined
      : placed.find((item) => item.id === selectedId);

  const selectedRect =
    selected === undefined
      ? undefined
      : preview !== null && preview.id === selected.id
        ? preview.rect
        : selected.rect;

  /** 每次渲染重建都无害：它只持有这一帧的度量与回调，按下当时取值才不会被陈旧闭包坑 */
  const host: PointerHost = { metrics, onSelect, onTransformChange };

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>, item: PlacedElement): void {
    // 编辑态的拖动不该顺带选中文字或触发原生拖放
    event.preventDefault();
    pointerDownOnElement(host, dragRef, item, event);
    // 只给真的起拖了的元素捕获指针：捕获后 pointermove / pointerup 都回到这个
    // 容器，指针甩出元素外也不会断；锁定元素不起拖，就不必绕这一圈
    if (dragRef.current !== null) event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>): void {
    pointerMoveWithDrag(host, dragRef, event);
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>): void {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    pointerUpFromDrag(dragRef);
  }

  const layerStyle: CSSProperties = {
    position: "relative",
    width: canvas.width,
    height: canvas.height,
  };

  return (
    <div data-role="ui-element-layer" className="ui-element-layer" style={layerStyle}>
      {/* 唯一的绘制处：不传 scale，缩放由外层视口的 transform 承担 */}
      <SceneRenderer
        scene={scene}
        snapshot={snapshot}
        canvas={canvas}
        resolveAsset={resolveAsset}
        animate={false}
      />
      {placed.map((item) => (
        <div
          key={item.id}
          data-role="ui-element-hit"
          data-element-id={item.id}
          style={hitStyle(item.rect)}
          onPointerDown={(event) => {
            handlePointerDown(event, item);
          }}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        />
      ))}
      {selected === undefined ? null : (
        <SelectionBox
          rect={
            previewRotation !== null && previewRotation.id === selected.id
              ? { ...(selectedRect === undefined ? selected.rect : selectedRect), rotation: previewRotation.deg }
              : (selectedRect === undefined ? selected.rect : selectedRect)
          }
          scale={scale}
          onResizeDrag={onResizeEnd === undefined ? undefined : applyResize}
          onRotateDrag={onRotateEnd === undefined ? undefined : applyRotate}
        />
      )}
    </div>
  );
}
