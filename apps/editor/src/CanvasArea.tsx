/**
 * 中区：画布（T30 五区之一）。
 *
 * 结构是 `<Viewport>` 包 `<ElementLayer>`（SelectionBox 由 ElementLayer 内部套，
 * 不在这里再画一遍）。绘制全委托给 editor-ui/renderer，本文件不出现第二套绘制。
 *
 * 缩放只传一次：`scale` 给 `<Viewport>` 做 transform、给 `<ElementLayer>` 做 hit-test
 * 与线宽补偿；`<SceneRenderer>` 在 ElementLayer 里**不再收 scale**（CHG-023）——
 * 传两遍缩放会乘两次，元素会跑偏。
 *
 * 拖动落地（裁定三）：`onTransformChange` 是逐帧增量回调，这里只往 ref 累加、
 * **不逐帧写 doc**；在包裹层的 `onPointerUp`（合成事件从 ElementLayer 冒泡上来）
 * 作为"拖完"信号，此时把累加的位移换算成新的 transform.x / transform.y，
 * 经 `patchFields` 一次写入（唯一 setDoc 站点）。
 */
import { useMemo, useRef } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { resolveScene } from "@repo/engine";
import { ElementLayer, Viewport, clamp01, type RelativeDelta } from "@repo/editor-ui";
import { useEditor } from "./app-provider.tsx";

/** 编辑画布取的场景内毫秒：fixture 元素铺满整段场景，0 即可见全部 */
const EDIT_LOCAL_T = 0;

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

  // scale / offset 是纯视图状态（不属于文档），留在本区；T30 不接滚轮/平移手势
  const scale = 1;
  const offset = useMemo(() => ({ x: 0, y: 0 }), []);
  const snapshot = useMemo(() => resolveScene(scene, EDIT_LOCAL_T), [scene]);
  const dragRef = useRef<DragAccum | null>(null);

  const handleTransformChange = (id: string, delta: RelativeDelta): void => {
    const acc = dragRef.current;
    if (acc !== null && acc.id === id) {
      acc.dx += delta.dx;
      acc.dy += delta.dy;
    } else {
      dragRef.current = { id, dx: delta.dx, dy: delta.dy };
    }
    // 关键：这里不碰 doc，避免一次拖动变成逐帧写（撤销栈会变成几十条退不回去）
  };

  const flushDrag = (): void => {
    const acc = dragRef.current;
    if (acc === null) return;
    dragRef.current = null;
    const target = scene.elements.find((element) => element.id === acc.id);
    if (target === undefined) return;
    const x = clamp01(target.transform.x + acc.dx);
    const y = clamp01(target.transform.y + acc.dy);
    // 一次写入：x、y 合并进同一 patchFields 调用 → 同一个 setDoc
    patchFields(acc.id, [
      ["transform.x", x],
      ["transform.y", y],
    ]);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    // 点空白取消选中：命中元素时 ElementLayer 已把 onSelect 冒泡上来，这里据 DOM 判定
    const hit = (event.target as HTMLElement).closest('[data-role="ui-element-hit"]');
    if (hit === null) select(null);
  };

  return (
    <div
      data-role="editor-canvasarea"
      style={FRAME_STYLE}
      onPointerDown={handlePointerDown}
      onPointerUp={flushDrag}
    >
      <Viewport canvasW={canvas.width} canvasH={canvas.height} scale={scale} offset={offset}>
        <ElementLayer
          scene={scene}
          snapshot={snapshot}
          canvas={canvas}
          scale={scale}
          selectedId={selectedElementId}
          onSelect={select}
          onTransformChange={handleTransformChange}
        />
      </Viewport>
    </div>
  );
}
