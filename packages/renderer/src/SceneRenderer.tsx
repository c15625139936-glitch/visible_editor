/**
 * 帧容器（X05 基座，02 第 5.5 节的宿主骨架）。
 *
 * 职责边界：
 * - 只吃**已算好的** snapshot。不 import engine 的 Clock / resolveScene，
 *   不读 Date、不持有动画状态（C3 不变量：时间已经体现在 snapshot 里）。
 * - 只管几何、裁剪与绘制顺序，不画元素内容。元素内容由 X06 从
 *   `renderElement` 插槽接进来；这一轮没有插槽实现，已知类型渲染为空容器。
 * - 编辑器的选中框、拖拽、缩放手柄属 editor-ui，不进这个组件（02 第 9.3 节）。
 *
 * 绘制顺序：snapshot.elements 已由 engine 按 zIndex 稳定升序排好，这里严格按
 * 数组顺序产出 DOM，**不再排序、也不写 CSS zIndex**。absolute 兄弟节点无 z-index
 * 时按文档顺序绘制，与数组顺序天然一致；再写一份 z-index 就成了第二个来源。
 */
import type { CSSProperties, ReactNode } from "react";
import type { AnimatableProperty, Canvas, Element, Scene } from "@repo/schema";
import { getElementSpec } from "@repo/element-spec";
import { toPixelRect, type PixelRect } from "./geometry";

/** 单个元素的求值结果。与 @repo/engine 的 ResolvedElement 结构一致，刻意不 import */
export interface RenderedElement {
  element: Element;
  /** t 是否落在该元素的时间区间内 */
  visible: boolean;
  /** 动画属性覆盖表；当前恒为 {}，形状由 engine 侧冻结（CHG-007） */
  props: Partial<Record<AnimatableProperty, number>>;
}

/** 场景在某一时刻的画面状态。与 @repo/engine 的 SceneSnapshot 结构一致 */
export interface RenderSnapshot {
  localT: number;
  elements: readonly RenderedElement[];
}

/** X06 元素渲染器拿到的入参：矩形已换算完，渲染器不得再读 transform 算位置 */
export interface ElementSlotArgs {
  element: Element;
  rect: PixelRect;
  /** 动画覆盖表，X06/W1 在此消费 */
  props: Readonly<Partial<Record<AnimatableProperty, number>>>;
  /** 容器 CSS 缩放比，仅用于补偿线宽、圆角等视觉细节 */
  scale: number;
}

export interface SceneRendererProps {
  scene: Scene;
  snapshot: RenderSnapshot;
  canvas: Canvas;
  /**
   * 显示缩放，只作用于外层容器的 CSS transform，不进入像素换算。
   * 写成 `number | undefined` 是因为全仓 exactOptionalPropertyTypes 打开，
   * 宿主传一个可能为 undefined 的变量时要允许显式传值。
   */
  scale?: number | undefined;
  /** 元素内容插槽；缺席时已知类型渲染空容器，未知类型渲染兜底灰块 */
  renderElement?: ((args: ElementSlotArgs) => ReactNode) | undefined;
}

/** 兜底占位的配色：不参与文档数据，纯展示常量 */
const FALLBACK_BACKGROUND = "#D4D4D4";
const FALLBACK_COLOR = "#3F3F46";

/** 未知元素类型的兜底：灰块 + 类型名，不抛错、不拖垮整帧（02 第 5.5 节 / 40 号规则） */
function UnknownElementFallback({ type }: { type: string }): ReactNode {
  const style: CSSProperties = {
    width: "100%",
    height: "100%",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: FALLBACK_BACKGROUND,
    color: FALLBACK_COLOR,
    fontFamily: "system-ui, sans-serif",
    fontSize: 14,
    overflow: "hidden",
  };
  return <div style={style}>{`未知元素：${type}`}</div>;
}

/** 只读渲染一棵场景树。编辑器画布、播放页、导出宿主共用这一个组件 */
export function SceneRenderer(props: SceneRendererProps): ReactNode {
  const { scene, snapshot, canvas, scale, renderElement } = props;
  const displayScale = scale ?? 1;

  const containerStyle: CSSProperties = {
    position: "relative",
    width: canvas.width,
    height: canvas.height,
    // 裁剪：超出画布的元素不外溢（X05 交付项之一）
    overflow: "hidden",
    backgroundColor: scene.background,
    transform: displayScale === 1 ? undefined : `scale(${displayScale})`,
    transformOrigin: displayScale === 1 ? undefined : "top left",
  };

  return (
    <div
      data-role="scene"
      data-scene-id={scene.id}
      data-local-t={snapshot.localT}
      style={containerStyle}
    >
      {snapshot.elements.map((resolved, order) => {
        // 不在时间区间内的元素不产出 DOM：画布上没有它，编辑器的图层轮廓归 editor-ui
        if (!resolved.visible) return null;

        const { element, props: overrides } = resolved;
        const rect = toPixelRect(element.transform, canvas);
        const frameStyle: CSSProperties = {
          position: "absolute",
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          transform: `rotate(${rect.rotation}deg)`,
          transformOrigin: "center",
          opacity: element.opacity,
        };

        // 合法 type 以 element-spec 注册表为准，不在 renderer 里再抄一份联合成员
        const isKnownType = getElementSpec(element.type) !== undefined;
        const content: ReactNode = isKnownType
          ? renderElement?.({ element, rect, props: overrides, scale: displayScale })
          : <UnknownElementFallback type={element.type} />;

        return (
          <div
            key={element.id}
            data-role="element"
            data-element-id={element.id}
            data-element-type={element.type}
            data-z-index={element.zIndex}
            data-order={order}
            style={frameStyle}
          >
            {content}
          </div>
        );
      })}
    </div>
  );
}
