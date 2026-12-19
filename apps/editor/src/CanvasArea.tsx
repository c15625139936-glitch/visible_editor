/**
 * 中区：画布（T30 五区之一）。
 *
 * 结构是 `<Viewport>` 包 `<ElementLayer>`（SelectionBox 由 ElementLayer 内部套，
 * 不在这里再画一遍）。绘制全委托给 editor-ui/renderer，本文件不出现第二套绘制。
 *
 * 缩放只传一次：`scale` 由本区容器实测算出（contain 适配），同一个值既给
 * `<Viewport>` 做 transform、又给 `<ElementLayer>` 做 hit-test 与线宽补偿；
 * `<SceneRenderer>` 在 ElementLayer 里**不再收 scale**（CHG-023）。
 *
 * 拖动落地（裁定三）：`onTransformChange` 是逐帧增量回调，这里只往 ref 累加、
 * **不逐帧写 doc**；在包裹层的 `onPointerUp` 作为"拖完"信号，此时把累加的位移
 * 换算成新的 transform.x / transform.y，经 `patchFields` 一次写入。
 *
 * 写入路径（T16-j 后已分化，别再照「唯一 setDoc 站点」找）：
 * 拖动中/松手位移/旋转 → `patchFields`（单字段）；
 * 缩放松手 → 整块四值交一条 `element.transform`（`rotation` 不在其四值内）。
 *
 * 多选（T15-b）：`Shift` 点选走 `selectToggle`（在**捕获阶段**拦下，ElementLayer
 * 的起拖不会发生）；空白处拖拽画框选矩形，松手按交叠判定 `selectMany`。
 * 框选与多选轮廓都画在本层，`SelectionBox` 仍只负责主选中——两条路径不互相接管。
 */
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import type {
  DragEvent as ReactDragEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { resolveScene } from "@repo/engine";
import {
  ElementLayer,
  snapMove,
  type SnapLine,
  type SnapSpacing,
  Viewport,
  clamp01,
  fitScale,
  MIN_SCALE,
  type RelativeDelta,
  type ViewportTransform,
} from "@repo/editor-ui";
import type { DocCommand } from "@repo/editor-core";
import { uniqueElementId } from "@repo/editor-core";
import { getElementSpec } from "@repo/element-spec";
import { useEditor } from "./app-provider.tsx";
import { gridSnapSteps } from "./view-pref.ts";
import { planMediaInsertion } from "./asset-insert.ts";
import { ASSET_DRAG_TYPE, decodeAssetDragPayload, toAssetMediaLike } from "./asset-drop.ts";
import {
  composeCrop,
  FULL_CROP,
  isFullCrop,
  type CropPick,
} from "@repo/editor-ui";
import type { CropRect } from "@repo/schema";
import { CropOverlay } from "./crop-overlay.tsx";
import { idsWithinMarquee, marqueeRect, type MarqueeRect } from "./marquee.ts";
import { sameTransform } from "./value-guards.ts";

/** 编辑画布取的场景内毫秒：fixture 元素铺满整段场景，0 即可见全部 */
const EDIT_LOCAL_T = 0;

/** 吸附阈值（相对单位）：画布短边的 0.8% */
const SNAP_THRESHOLD_REL = 0.008;
/** T48a：参考线改成扁平列表（每条自带 axis/kind），一次吸附可能同时命中多条 */
const EMPTY_GUIDES: readonly SnapLine[] = [];
/** T48b：等距参考线是"缺口段"（from→to），与参考线分开存 */
const EMPTY_SPACINGS: readonly SnapSpacing[] = [];
/** 间距提示线的颜色：与参考线区分开，橙色在深浅两套主题下都可读 */
const SPACING_STROKE = "#e8590c";

/** 小于这个尺寸的框选视为误触（画布 px），不做选择也不改集合 */
const MARQUEE_MIN_PX = 2;

/** 多选轮廓与框选的描边色，与吸附线同色系 */
const MARQUEE_STROKE = "#2F6FEB";

const FRAME_STYLE: CSSProperties = {
  position: "relative",
  width: "100%",
  height: "100%",
  overflow: "hidden",
  backgroundColor: "var(--color-bg)",
};

/** 累加中的拖动：拖的是哪个元素 + 到目前为止的相对位移合计 */
interface DragAccum {
  id: string;
  dx: number;
  dy: number;
}

export interface CanvasAreaProps {
  /** 画网格线（视图偏好，T48c）。缺省不画，老调用方行为不变 */
  readonly showGrid?: boolean | undefined;
  /** 吸附总开关（边/中线/等距/网格一起管）。缺省为开 */
  readonly snapEnabled?: boolean | undefined;
}

export function CanvasArea(props: CanvasAreaProps = {}): ReactNode {
  const { showGrid = false, snapEnabled = true } = props;
  const {
    scene,
    canvas,
    selectedElementId,
    selectedElementIds,
    select,
    selectToggle,
    selectMany,
    patchFields,
    applyDocCommands,
    assets,
    reportCommandError,
    cropElementId,
    endCrop,
  } = useEditor();

  const snapshot = useMemo(() => resolveScene(scene, EDIT_LOCAL_T), [scene]);
  const [guides, setGuides] = useState<readonly SnapLine[]>(EMPTY_GUIDES);
  const [spacings, setSpacings] = useState<readonly SnapSpacing[]>(EMPTY_SPACINGS);
  const dragRef = useRef<DragAccum | null>(null);

  // 框选：ref 是几何真值（pointerup 读到的是最新一帧），state 只负责画
  const [marquee, setMarquee] = useState<MarqueeRect | null>(null);
  const marqueeRef = useRef<MarqueeRect | null>(null);
  const marqueeAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const marqueeAdditiveRef = useRef(false);
  /** 捕获阶段已处理过 Shift 点选：冒泡处理器要跳过本次 pointerdown */
  const shiftHandledRef = useRef(false);
  /**
   * 就地改字（`ELM-07`）：双击文字元素时，在画布坐标系里盖一个 textarea。
   * `null` = 没在编辑。存 `value` 而不是只存 id，是因为编辑中的文字不该被外部
   * 改动（另一标签页保存、撤销）在打字途中抽走光标。
   */
  const [editing, setEditing] = useState<{ readonly id: string; readonly value: string } | null>(null);
  /**
   * T52 裁剪态里"这一刀"选中的可见区区段；`null` = 还没拖。
   * 与 `cropElementId` 不同：那个是"在裁剪模式里"，这个是"本次拖出了哪一块"。
   */
  const [cropPick, setCropPick] = useState<CropPick | null>(null);

  // T30-fix-1：scale 只有一个来源——本区容器的实测宽高。
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [view, setView] = useState<ViewportTransform>({
    scale: MIN_SCALE,
    offset: { x: 0, y: 0 },
  });

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (el === null) return;
    const measure = (): void => {
      const box = el.getBoundingClientRect();
      // fitScale 不防非正尺寸：boxW=0 时两轴比值皆负，clampScale 落到 MIN_SCALE，
      // 画布会飞出可见区且不抛错——只能由调用方跳过这次 measure。
      if (!box.width || !box.height) return;
      const next = fitScale(canvas.width, canvas.height, box.width, box.height);
      setView({
        scale: next,
        offset: {
          x: (box.width - canvas.width * next) / 2,
          y: (box.height - canvas.height * next) / 2,
        },
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [canvas.width, canvas.height]);

  /** 屏幕坐标 → 画布 px（框选只在画布坐标系里算，不掺屏幕像素） */
  function toCanvasPoint(event: ReactPointerEvent<HTMLDivElement>): { x: number; y: number } | null {
    const el = containerRef.current;
    if (el === null) return null;
    const box = el.getBoundingClientRect();
    return {
      x: (event.clientX - box.left - view.offset.x) / view.scale,
      y: (event.clientY - box.top - view.offset.y) / view.scale,
    };
  }

  /** 元素的画布 px 外框；基准与 toPixelRect 契约一致（宽高按画布宽、纵向位置按画布高） */
  function elementBox(element: {
    id: string;
    transform: { x: number; y: number; width: number; height: number };
  }): { id: string; x: number; y: number; width: number; height: number } {
    return {
      id: element.id,
      x: element.transform.x * canvas.width,
      y: element.transform.y * canvas.height,
      width: element.transform.width * canvas.width,
      height: element.transform.height * canvas.width,
    };
  }

  function updateMarquee(next: MarqueeRect): void {
    marqueeRef.current = next;
    setMarquee(next);
  }

  const handleTransformChange = (id: string, delta: RelativeDelta): void => {
    const acc = dragRef.current;
    if (acc !== null && acc.id === id) {
      acc.dx += delta.dx;
      acc.dy += delta.dy;
    } else {
      dragRef.current = { id, dx: delta.dx, dy: delta.dy };
      setGuides(EMPTY_GUIDES);
      setSpacings(EMPTY_SPACINGS);
    }
  };

  const flushDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const acc = dragRef.current;
    if (acc === null) return;
    dragRef.current = null;
    const target = scene.elements.find((element) => element.id === acc.id);
    if (target === undefined) {
      setGuides(EMPTY_GUIDES);
      setSpacings(EMPTY_SPACINGS);
      return;
    }
    const width = target.transform.width;
    const height = target.transform.height;
    const rawX = clamp01(target.transform.x + acc.dx);
    const rawY = clamp01(target.transform.y + acc.dy);
    const others = scene.elements
      .filter((element) => element.id !== acc.id)
      .map((element) => element.transform);
    // 网格吸附要同时满足：网格开着、吸附开着、当前缩放下格线还画得出来（gridSnapSteps 里判）
    const gridSnap = gridSnapSteps(
      { grid: showGrid, snap: snapEnabled },
      canvas,
      view.scale,
    );
    const snapped = snapMove({ x: rawX, y: rawY, width, height }, others, SNAP_THRESHOLD_REL, {
      enabled: event.altKey !== true && snapEnabled,
      grid: gridSnap,
    });
    const x = clamp01(rawX + snapped.dx);
    const y = clamp01(rawY + snapped.dy);
    setGuides(snapped.guides);
    setSpacings(snapped.spacings);
    patchFields(acc.id, [
      ["transform.x", x],
      ["transform.y", y],
    ]);
  };

  /**
   * T52 裁剪目标：只有"在裁剪态"且选中的就是它、且元素还活着时才画浮层。
   * 能力位从 spec 读（`croppable`），不在这里判类型。
   */
  const cropTarget =
    cropElementId === null
      ? null
      : (() => {
          if (selectedElementId !== cropElementId) return null;
          const element = scene.elements.find((item) => item.id === cropElementId);
          if (element === undefined || element.type !== "image") return null;
          if (getElementSpec(element.type)?.capabilities.croppable !== true) return null;
          return element;
        })();
  const cropBox = cropTarget === null ? null : elementBox(cropTarget);

  /**
   * 应用裁剪：把"这一刀"复合进已有 crop（在已裁过的图上再裁一刀 = 再乘一次），
   * 结果等于整图就把字段删掉（不存 `{0,0,1,1}` 这种"没裁的裁剪"）。
   */
  function applyCrop(): void {
    if (cropTarget === null || cropPick === null) return;
    const next: CropRect = composeCrop(cropTarget.crop ?? FULL_CROP, cropPick);
    const value: CropRect | undefined = isFullCrop(next) ? undefined : next;
    applyDocCommands(
      [{ kind: "element.patch", sceneId: scene.id, elementId: cropTarget.id, path: "crop", value }],
      "element.patch",
    );
    setCropPick(null);
    endCrop();
  }

  /** 旋转手柄松手：一次写入 transform.rotation（吸附已在 ElementLayer 里做） */
  const handleRotateEnd = (id: string, rotation: number): void => {
    patchFields(id, [["transform.rotation", rotation]]);
  };

  const handleResizeEnd = (id: string, rect: { x: number; y: number; width: number; height: number }): void => {
    // 缩放手柄拖回原点松手：几何没变就不发命令（T26-c3，与「拖回原位」同一条判据）
    const current = scene.elements.find((element) => element.id === id)?.transform;
    if (current !== undefined && sameTransform(current, rect)) return;
    // 一条 element.transform 换四值（T16-j）：意图是「整块几何」，不是四次字段修改
    const command: DocCommand = {
      kind: "element.transform",
      sceneId: scene.id,
      elementId: id,
      transform: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
    };
    applyDocCommands([command], "resize");
  };

  /**
   * 双击进文字元素 = 就地改字（`ELM-07`）。
   *
   * 为什么双击而不是再加一个右栏按钮：右栏的 `textarea` 早就有了（T26-b），但改一句
   * 文案要「选中 → 看向右栏 → 找到文字框 → 改完回画布」，视线来回三次。双击是
   * 图形编辑器里最不需要解释的手势。
   *
   * 只对 `type === "text"` 生效：图片/形状没有文字可改，双击它们什么也不做
   * （不做成"双击打开属性面板"——那是另一个交互，别偷偷塞进这个手势里）。
   */
  const handleDoubleClick = (event: ReactPointerEvent<HTMLDivElement> | ReactMouseEvent<HTMLDivElement>): void => {
    const hit = (event.target as HTMLElement).closest('[data-role="ui-element-hit"]');
    const hitId = hit === null ? null : hit.getAttribute("data-element-id");
    if (hitId === null) return;
    const element = scene.elements.find((item) => item.id === hitId);
    if (element === undefined || element.type !== "text") return;
    select(element.id);
    setEditing({ id: element.id, value: element.text });
  };

  /**
   * 提交就地编辑。三条判据：
   * - `text` 在 schema 里是 `min(1)`：清空等于删掉元素内容，这里**不接受空串**，
   *   按"放弃本次编辑、保留原文"处理（不然会撞 VALIDATION 弹提示，用户只想清空重打）；
   * - 值没变就不发命令（否则撤销栈里多一格"按了没反应"）；
   * - 一条命令一次历史：撤销回到改字前，而不是逐字符回。
   */
  const commitEditing = (next: string | null): void => {
    const current = editing;
    setEditing(null);
    if (current === null) return;
    if (next === null) return;
    const trimmed = next.trim();
    if (trimmed === "") return;
    const element = scene.elements.find((item) => item.id === current.id);
    if (element === undefined || element.type !== "text" || element.text === next) return;
    applyDocCommands(
      [{ kind: "element.patch", sceneId: scene.id, elementId: current.id, path: "text", value: next }],
      "element.patch",
    );
  };

  /** 捕获阶段：Shift 点元素 = 只切集合。拦在 ElementLayer 之前，起拖不会发生。 */
  const handlePointerDownCapture = (event: ReactPointerEvent<HTMLDivElement>): void => {
    shiftHandledRef.current = false;
    if (!event.shiftKey) return;
    const hit = (event.target as HTMLElement).closest('[data-role="ui-element-hit"]');
    const hitId = hit === null ? null : hit.getAttribute("data-element-id");
    if (hitId === null) return;
    event.stopPropagation();
    event.preventDefault();
    shiftHandledRef.current = true;
    selectToggle(hitId);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    setGuides(EMPTY_GUIDES);
    if (shiftHandledRef.current) {
      shiftHandledRef.current = false;
      return;
    }
    const hit = (event.target as HTMLElement).closest('[data-role="ui-element-hit"]');
    if (hit !== null) return;
    // 点空白：非 Shift 先清空选中（既有语义），随后开始画框
    if (!event.shiftKey) select(null);
    const point = toCanvasPoint(event);
    if (point === null) return;
    marqueeAnchorRef.current = point;
    marqueeAdditiveRef.current = event.shiftKey;
    updateMarquee(marqueeRect(point, point));
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const anchor = marqueeAnchorRef.current;
    if (anchor === null) return;
    const point = toCanvasPoint(event);
    if (point === null) return;
    updateMarquee(marqueeRect(anchor, point));
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const anchor = marqueeAnchorRef.current;
    const region = marqueeRef.current;
    marqueeAnchorRef.current = null;
    const additive = marqueeAdditiveRef.current;
    marqueeAdditiveRef.current = false;

    if (anchor !== null) {
      marqueeRef.current = null;
      setMarquee(null);
      if (region !== null && region.width > MARQUEE_MIN_PX && region.height > MARQUEE_MIN_PX) {
        const hits = idsWithinMarquee(region, scene.elements.map(elementBox));
        if (hits.length > 0) {
          const base = additive ? selectedElementIds : [];
          selectMany(Array.from(new Set([...base, ...hits])));
        }
      }
    }

    flushDrag(event);
  };

  /**
   * 素材拖入（`CAN-01`）：唯一入口是"素材 id"，几何全部交给 `planMediaInsertion`——
   * 与素材库的「插入画布」按钮同一份口径（80% 装框、居中、contain）。两条入口各算一遍
   * 尺寸的话，同一个素材点进去和拖进去会不一样大，而用户无从解释谁对。
   *
   * 只认我们自己的 MIME：从桌面拖一个 png 进来拿不到素材 id，`src` 只能是 `blob:` 临时地址。
   */
  const [dropActive, setDropActive] = useState(false);

  const handleDragOver = (event: ReactDragEvent<HTMLDivElement>): void => {
    if (!event.dataTransfer.types.includes(ASSET_DRAG_TYPE)) return;
    // 不 preventDefault 浏览器就认为这里不是放置区，drop 事件永远不会来
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDropActive(true);
  };

  const handleDragLeave = (event: ReactDragEvent<HTMLDivElement>): void => {
    // 从容器挪到子元素也会触发 dragleave；relatedTarget 还在容器里就不算离开
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    setDropActive(false);
  };

  const handleDrop = (event: ReactDragEvent<HTMLDivElement>): void => {
    const raw = event.dataTransfer.getData(ASSET_DRAG_TYPE);
    if (raw === "") return;
    event.preventDefault();
    setDropActive(false);
    const payload = decodeAssetDragPayload(raw);
    if (payload === null) {
      reportCommandError("拖入素材", "拖拽数据不完整（可能来自旧页面或别的标签页），重开素材库再拖一次");
      return;
    }
    if (assets === null) {
      reportCommandError("拖入素材", "素材服务没连上，拿不到素材地址；先确认已登录并选中项目");
      return;
    }
    void assets.url(payload.id).then((res) => {
      if (!res.ok) {
        reportCommandError("取素材地址", res.error.message);
        return;
      }
      const plan = planMediaInsertion({
        scene,
        canvas,
        asset: toAssetMediaLike(payload),
        src: res.data.url,
        id: uniqueElementId(scene, payload.mimeType.startsWith("video/") ? "video" : "image"),
      });
      if (!plan.ok) {
        reportCommandError("拖入素材", plan.reason);
        return;
      }
      // 一条命令 = 一次历史：Ctrl+Z 一次就把这张图撤掉
      if (applyDocCommands([{ kind: "element.add", sceneId: scene.id, element: plan.element }], "element.add")) {
        select(plan.element.id);
      }
    });
  };

  const editingCandidate = editing === null ? undefined : scene.elements.find((item) => item.id === editing.id);
  const editingElement = editingCandidate !== undefined && editingCandidate.type === "text" ? editingCandidate : null;
  const editingRect = editingElement === null ? null : elementBox(editingElement);

  return (
    <div
      ref={containerRef}
      data-role="editor-canvasarea"
      style={FRAME_STYLE}
      onPointerDownCapture={handlePointerDownCapture}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onDoubleClick={handleDoubleClick}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {dropActive ? (
        <div
          data-role="canvas-drop-hint"
          style={{
            position: "absolute",
            inset: 0,
            border: "2px dashed var(--color-accent, #2563eb)",
            borderRadius: "4px",
            pointerEvents: "none",
            zIndex: 5,
          }}
        />
      ) : null}
      <Viewport
        canvasW={canvas.width}
        canvasH={canvas.height}
        scale={view.scale}
        offset={view.offset}
        grid={showGrid}
      >
        <div style={{ position: "relative", width: canvas.width, height: canvas.height }}>
          <ElementLayer
            scene={scene}
            snapshot={snapshot}
            canvas={canvas}
            scale={view.scale}
            selectedId={selectedElementId}
            onSelect={select}
            onTransformChange={handleTransformChange}
            onResizeEnd={handleResizeEnd}
            onRotateEnd={handleRotateEnd}
          />

          {cropTarget === null || cropBox === null ? null : (
            <CropOverlay
              rect={{
                left: cropBox.x,
                top: cropBox.y,
                width: cropBox.width,
                height: cropBox.height,
                rotation: cropTarget.transform.rotation,
              }}
              crop={cropTarget.crop}
              pick={cropPick}
              onPick={setCropPick}
              onApply={applyCrop}
              onCancel={() => {
                setCropPick(null);
                endCrop();
              }}
              onReset={() => {
                // 重置只删字段、留在裁剪态：用户可能想"从头再裁一刀"
                setCropPick(null);
                applyDocCommands(
                  [{ kind: "element.patch", sceneId: scene.id, elementId: cropTarget.id, path: "crop", value: undefined }],
                  "element.patch",
                );
              }}
              scale={view.scale}
            />
          )}

          {selectedElementIds.map((id) => {
            if (id === selectedElementId) return null;
            const element = scene.elements.find((item) => item.id === id);
            // T49：隐藏元素不在画布上，就不该有轮廓——画了等于骗人说"它在那儿"
            if (element === undefined || element.hidden === true) return null;
            const rect = elementBox(element);
            const rotation = element.transform.rotation;
            return (
              <div
                key={`multi:${id}`}
                data-role="ui-multi-outline"
                data-element-id={id}
                style={{
                  position: "absolute",
                  left: rect.x,
                  top: rect.y,
                  width: rect.width,
                  height: rect.height,
                  border: `1px dashed ${MARQUEE_STROKE}`,
                  transform: rotation === 0 ? undefined : `rotate(${String(rotation)}deg)`,
                  transformOrigin: "center",
                  pointerEvents: "none",
                }}
              />
            );
          })}

          {editingElement === null ? null : (
            <textarea
              data-role="element-text-editor"
              data-element-id={editingElement.id}
              defaultValue={editing?.value ?? ""}
              autoFocus
              style={{
                position: "absolute",
                left: editingRect?.x ?? 0,
                top: editingRect?.y ?? 0,
                width: editingRect?.width ?? 0,
                height: editingRect?.height ?? 0,
                boxSizing: "border-box",
                margin: 0,
                padding: 0,
                border: `1px solid ${MARQUEE_STROKE}`,
                outline: "none",
                resize: "none",
                background: "rgba(15, 23, 42, 0.92)",
                color: editingElement.style.color,
                fontFamily: editingElement.style.fontFamily,
                fontSize: editingElement.style.fontSize,
                fontWeight: editingElement.style.fontWeight,
                lineHeight: editingElement.style.lineHeight,
                textAlign: editingElement.style.align,
                overflow: "hidden",
              }}
              onBlur={(event) => {
                commitEditing(event.currentTarget.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  commitEditing(null);
                  return;
                }
                // Cmd/Ctrl+Enter 提交；单独 Enter 换行（多行文字是常态）
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  commitEditing(event.currentTarget.value);
                }
              }}
            />
          )}

          {marquee === null ? null : (
            <div
              data-role="ui-select-marquee"
              style={{
                position: "absolute",
                left: marquee.x,
                top: marquee.y,
                width: marquee.width,
                height: marquee.height,
                border: `1px dashed ${MARQUEE_STROKE}`,
                background: "rgba(47, 111, 235, 0.08)",
                pointerEvents: "none",
              }}
            />
          )}

          {/*
            T48b：等距参考线。一段缺口画成一条虚线，长度按相对单位换算成画布 px；
            x 轴缺口是横线（画在元素中线高度），y 轴缺口是竖线。
          */}
          {spacings.map((spacing) => (
            <div
              key={`sp:${spacing.axis}:${String(spacing.from)}:${String(spacing.to)}`}
              data-role="editor-snap-spacing"
              data-axis={spacing.axis}
              data-gap={spacing.gap.toFixed(6)}
              style={
                spacing.axis === "x"
                  ? {
                      position: "absolute",
                      left: `${String(spacing.from * canvas.width)}px`,
                      top: `${String(spacing.at * canvas.height)}px`,
                      width: `${String((spacing.to - spacing.from) * canvas.width)}px`,
                      height: 0,
                      borderTop: `1px dashed ${SPACING_STROKE}`,
                      pointerEvents: "none",
                    }
                  : {
                      position: "absolute",
                      top: `${String(spacing.from * canvas.height)}px`,
                      left: `${String(spacing.at * canvas.width)}px`,
                      height: `${String((spacing.to - spacing.from) * canvas.height)}px`,
                      width: 0,
                      borderLeft: `1px dashed ${SPACING_STROKE}`,
                      pointerEvents: "none",
                    }
              }
            />
          ))}
          {/*
            T48a：参考线一次可能多条，且分两类——
            实线是边对齐，虚线是中位对齐（画布中线或两元素中心线）。
            用同一条 data-role 保留既有选择器；data-kind 给 e2e/样式用。
          */}
          {guides.map((line) => (
            <div
              key={`${line.axis}:${line.kind}:${String(line.position)}`}
              data-role="editor-snap-guide"
              data-axis={line.axis}
              data-kind={line.kind}
              style={
                line.axis === "x"
                  ? {
                      position: "absolute",
                      left: `${String(line.position * canvas.width)}px`,
                      top: 0,
                      width: 0,
                      height: "100%",
                      borderLeft:
                        line.kind === "center" ? `1px dashed ${MARQUEE_STROKE}` : `1px solid ${MARQUEE_STROKE}`,
                      pointerEvents: "none",
                    }
                  : {
                      position: "absolute",
                      top: `${String(line.position * canvas.height)}px`,
                      left: 0,
                      width: "100%",
                      height: 0,
                      borderTop:
                        line.kind === "center" ? `1px dashed ${MARQUEE_STROKE}` : `1px solid ${MARQUEE_STROKE}`,
                      pointerEvents: "none",
                    }
              }
            />
          ))}
        </div>
      </Viewport>
    </div>
  );
}
