/**
 * 中区：画布（T30 五区之一）。
 *
 * 结构是 `<Viewport>` 包 `<ElementLayer>`（SelectionBox 由 ElementLayer 内部套，
 * 不在这里再画一遍）。绘制全委托给 editor-ui/renderer，本文件不出现第二套绘制。
 *
 * 缩放只传一次（但不再是常量）：T30-fix-1 后 `scale` 由本区容器实测算出（contain 适配），
 * 同一个值既给 `<Viewport>` 做 transform、又给 `<ElementLayer>` 做 hit-test 与线宽补偿；
 * `<SceneRenderer>` 在 ElementLayer 里**不再收 scale**（CHG-023）——传两遍缩放会乘两次。
 *
 * 拖动跟手依赖这个 scale 是对的：`ElementLayer` 用 `screenDeltaToRelative(dx,dy,canvas·scale)`
 * 把屏幕位移换成相对位移，scale 从 1 变成约 0.47 后，指针挪多少元素就走多少；
 * 传错倍率会退化成"拖一点跑很多"。
 *
 * 拖动落地（裁定三）：`onTransformChange` 是逐帧增量回调，这里只往 ref 累加、
 * **不逐帧写 doc**；在包裹层的 `onPointerUp`（合成事件从 ElementLayer 冒泡上来）
 * 作为"拖完"信号，此时把累加的位移换算成新的 transform.x / transform.y，
 * 经 `patchFields` 一次写入（唯一 setDoc 站点）。
 */
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { resolveScene } from "@repo/engine";
import {
  ElementLayer,
  snapMove,
  Viewport,
  clamp01,
  fitScale,
  MIN_SCALE,
  type RelativeDelta,
  type ViewportTransform,
} from "@repo/editor-ui";
import { useEditor } from "./app-provider.tsx";

/** 编辑画布取的场景内毫秒：fixture 元素铺满整段场景，0 即可见全部 */
const EDIT_LOCAL_T = 0;

/** 吸附阈值（相对单位）：画布短边的 0.8% */
const SNAP_THRESHOLD_REL = 0.008;
const EMPTY_GUIDES: { readonly x: readonly number[]; readonly y: readonly number[] } = { x: [], y: [] };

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

export function CanvasArea(): ReactNode {
  const { scene, canvas, selectedElementId, select, patchFields } = useEditor();

  const snapshot = useMemo(() => resolveScene(scene, EDIT_LOCAL_T), [scene]);
  const [guides, setGuides] = useState<{ readonly x: readonly number[]; readonly y: readonly number[] }>(EMPTY_GUIDES);
  const dragRef = useRef<DragAccum | null>(null);

  // T30-fix-1：scale 只有一个来源——本区容器的实测宽高。绝不散到子组件、也不再写常量。
  const containerRef = useRef<HTMLDivElement | null>(null);
  // 纯视图态（不属于文档）：先给下限占位，挂载后 useLayoutEffect 立刻用实测值覆盖。
  const [view, setView] = useState<ViewportTransform>({
    scale: MIN_SCALE,
    offset: { x: 0, y: 0 },
  });

  // 画布按中区可用盒 contain 适配；容器尺寸变化时重算（派发书附录点名的唯一新增 hook 组合）。
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (el === null) return;
    const measure = (): void => {
      const box = el.getBoundingClientRect();
      // fitScale 不防非正尺寸：boxW=0 时 innerW = 0 - 2*FIT_PADDING 为负，两轴比值皆负，
      // Math.min 取到负值，clampScale 落到 MIN_SCALE；随后 offset=(0 - canvas·MIN_SCALE)/2 为负，
      // 画布飞出可见区。整个过程不抛错，所以只能由调用方跳过这次 measure，保留上一次有效 scale。
      if (!box.width || !box.height) return;
      const next = fitScale(canvas.width, canvas.height, box.width, box.height);
      // offset 由"画布居中"推出：缩放后的画布在容器里四周留白相等，不再写死 {0,0}
      setView({
        scale: next,
        offset: {
          x: (box.width - canvas.width * next) / 2,
          y: (box.height - canvas.height * next) / 2,
        },
      });
    };
    measure();
    // jsdom 无 ResizeObserver 实现（本文件要跑冒烟用例），缺它时只做一次首屏测量即可
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [canvas.width, canvas.height]);

  const handleTransformChange = (id: string, delta: RelativeDelta): void => {
    const acc = dragRef.current;
    if (acc !== null && acc.id === id) {
      acc.dx += delta.dx;
      acc.dy += delta.dy;
    } else {
      dragRef.current = { id, dx: delta.dx, dy: delta.dy };
    setGuides(EMPTY_GUIDES);
    }
    // 关键：这里不碰 doc，避免一次拖动变成逐帧写（撤销栈会变成几十条退不回去）
  };

  const flushDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const acc = dragRef.current;
    if (acc === null) return;
    dragRef.current = null;
    const target = scene.elements.find((element) => element.id === acc.id);
    if (target === undefined) {
      setGuides(EMPTY_GUIDES);
      return;
    }
    const width = target.transform.width;
    const height = target.transform.height;
    const rawX = clamp01(target.transform.x + acc.dx);
    const rawY = clamp01(target.transform.y + acc.dy);
    const others = scene.elements
      .filter((element) => element.id !== acc.id)
      .map((element) => element.transform);
    // 吸附只在落点算一次：拖动过程中逐帧算会把方向感吃掉
    const snapped = snapMove({ x: rawX, y: rawY, width, height }, others, SNAP_THRESHOLD_REL, {
      enabled: event.altKey !== true,
    });
    const x = clamp01(rawX + snapped.dx);
    const y = clamp01(rawY + snapped.dy);
    setGuides({ x: snapped.guides.x, y: snapped.guides.y });
    // 一次写入：x、y 合并进同一 patchFields 调用 → 同一个 setDoc
    patchFields(acc.id, [
      ["transform.x", x],
      ["transform.y", y],
    ]);
  };

  const handleResizeEnd = (id: string, rect: { x: number; y: number; width: number; height: number }): void => {
    // 一次写入：四条字段同一个 patchFields → 撤销栈里是一条
    patchFields(id, [
      ["transform.x", rect.x],
      ["transform.y", rect.y],
      ["transform.width", rect.width],
      ["transform.height", rect.height],
    ]);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    // 下一次交互开始先把上一次的吸附线擦掉，避免留在画布上像 bug
    setGuides(EMPTY_GUIDES);
    // 点空白取消选中：命中元素时 ElementLayer 已把 onSelect 冒泡上来，这里据 DOM 判定
    const hit = (event.target as HTMLElement).closest('[data-role="ui-element-hit"]');
    if (hit === null) select(null);
  };

  return (
    <div
      ref={containerRef}
      data-role="editor-canvasarea"
      style={FRAME_STYLE}
      onPointerDown={handlePointerDown}
      onPointerUp={flushDrag}
    >
      <Viewport
        canvasW={canvas.width}
        canvasH={canvas.height}
        scale={view.scale}
        offset={view.offset}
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
        />

        {guides.x.map((line) => (
          <div
            key={`gx:${String(line)}`}
            data-role="editor-snap-guide"
            data-axis="x"
            style={{
              position: "absolute",
              left: `${String(line * canvas.width)}px`,
              top: 0,
              width: 1,
              height: "100%",
              background: "#2F6FEB",
              pointerEvents: "none",
            }}
          />
        ))}
        {guides.y.map((line) => (
          <div
            key={`gy:${String(line)}`}
            data-role="editor-snap-guide"
            data-axis="y"
            style={{
              position: "absolute",
              top: `${String(line * canvas.height)}px`,
              left: 0,
              width: "100%",
              height: 1,
              background: "#2F6FEB",
              pointerEvents: "none",
            }}
          />
        ))}
        </div>
      </Viewport>
    </div>
  );
}
