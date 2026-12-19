/**
 * 帧容器（X05 基座 + X06 渲染器分发，02 第 5.5 节的宿主）。
 *
 * 职责边界：
 * - 只吃**已算好的** snapshot。不 import engine 的 Clock / resolveScene，
 *   不读 Date、不持有动画状态（C3 不变量：时间已经体现在 snapshot 里）。
 * - 只管几何、裁剪、绘制顺序与元素容器的 opacity，元素内容一律下沉给
 *   renderers 注册表（X06）。这里不留第二套分发入口。
 * - 编辑器的选中框、拖拽、缩放手柄属 editor-ui，不进这个组件（02 第 9.3 节）。
 *
 * 绘制顺序：snapshot.elements 已由 engine 按 zIndex 稳定升序排好，这里严格按
 * 数组顺序产出 DOM，**不再排序、也不写 CSS zIndex**。absolute 兄弟节点无 z-index
 * 时按文档顺序绘制，与数组顺序天然一致；再写一份 z-index 就成了第二个来源。
 */
import type { CSSProperties, ReactNode } from "react";
import type { AnimatableProperty, Canvas, Element, Scene } from "@repo/schema";
import { getElementRenderer } from "./renderers";
import { toAnimatedRect, type PixelRect } from "./geometry";
import { clamp01, round4 } from "./progress";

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

/** 元素渲染器拿到的入参（02 第 5.4 节 RenderContext 的当前形态） */
export interface ElementSlotArgs {
  element: Element;
  rect: PixelRect;
  /** 动画覆盖表；X06 只消费 opacity，几何覆盖待 W1 进 geometry 合并 */
  props: Readonly<Partial<Record<AnimatableProperty, number>>>;
  /** 容器 CSS 缩放比，仅用于补偿线宽、圆角等视觉细节 */
  scale: number;
  /** 素材地址解析：由宿主注入，缺省为恒等函数（02 第 5.4 节纪律 3） */
  resolveAsset: (url: string) => string;
  /**
   * 画面元素 → 池的接驳（T21-fix / CHG-037 D1）：video renderer 把渲染树里那个真实
   * `<video>` 节点交出去，宿主再 `createDomVideo(el)` 交给池——被 seek 的就是画面上这一个。
   * 仅 video renderer 消费；其它 renderer 忽略。卸载时会以 null 回调。
   */
  attachVideoElement?: ((el: HTMLVideoElement | null) => void) | undefined;
  /**
   * video 的 preload，由宿主指定（CHG-037）；缺省 "auto"，因为池要立刻 seek 到位。
   * 仅 video renderer 消费。
   */
  videoPreload?: "none" | "metadata" | "auto" | undefined;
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
  /** 素材解析注入；不传即恒等，renderer 自己不发请求、不拼 storage 地址 */
  resolveAsset?: ((url: string) => string) | undefined;
  /**
   * 把渲染树里每个 video 的真实 DOM 节点接驳给宿主（T21-fix / CHG-037 D1）。
   * 宿主据此 `createDomVideo(el)` 交给池，使「画面里的元素」与「被池 seek 的元素」为同一对象。
   * 不传即不接驳（编辑/静态预览等无需池驱动的场景）。
   */
  onVideoElement?: ((elementId: string, el: HTMLVideoElement | null) => void) | undefined;
  /** video 的 preload，透传给 video renderer；缺省 "auto"（池要立刻 seek 到位） */
  videoPreload?: "none" | "metadata" | "auto" | undefined;
  /**
   * 是否把快照里的动画覆盖表套到几何上（T53）。
   *
   * 缺省 `true`：播放页与导出必须看到动画。编辑画布与模板缩略图传 `false`——
   * 编辑时元素要停在"作者放它的位置"，入场动画一开始常常在画面外或半透明，
   * 套上去反而点不到、看不清；缩略图同理要一张静态代表图。
   */
  animate?: boolean | undefined;
}

/** 兜底占位的配色：不参与文档数据，纯展示常量 */
const FALLBACK_BACKGROUND = "#D4D4D4";
const FALLBACK_COLOR = "#3F3F46";

function identityAsset(url: string): string {
  return url;
}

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
  const { scene, snapshot, canvas, scale, resolveAsset, onVideoElement, videoPreload } = props;
  const animate = props.animate !== false;
  const displayScale = scale ?? 1;
  const resolve = resolveAsset ?? identityAsset;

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
        // T49：hidden 再兜一次。engine 已把 hidden 折进 visible，这里重复判断是故意的——
        // 渲染器是播放页与导出的唯一出口，任何手搓的快照（测试、外部调用方）都不该把隐藏元素漏出去
        if (!resolved.visible || resolved.element.hidden === true) return null;

        const { element, props: overrides } = resolved;
        // 几何覆盖在这里合并（唯一一处）：动画的 x/y/width/height/rotation/scale 生效
        const rect = animate
          ? toAnimatedRect(element.transform, canvas, overrides)
          : toAnimatedRect(element.transform, canvas, {});
        // 擦除（T54）：0–1 的进度翻译成从左往右的 clip-path。挂在元素框上而不是内容里，
        // 这样圆角、边框、滤镜一起被揭开；缺省不写，老文档的 style 一字不变。
        const wipe = animate && overrides.wipe !== undefined ? clamp01(overrides.wipe) : undefined;
        const frameStyle: CSSProperties = {
          position: "absolute",
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          transform: `rotate(${rect.rotation}deg)`,
          transformOrigin: "center",
          // X06 只做 opacity 覆盖；几何覆盖归 geometry，不在这里叠加第二次
          opacity: overrides.opacity ?? element.opacity,
          ...(wipe === undefined || wipe >= 1
            ? {}
            : { clipPath: `inset(0 ${String(round4((1 - wipe) * 100))}% 0 0)` }),
        };

        // 已注册的类型走渲染器，未注册的一律灰块兜底（包含 type:"group" 这类未来成员）
        const render = getElementRenderer(element.type);
        const content: ReactNode = render ? (
          render({
            element,
            rect,
            props: overrides,
            scale: displayScale,
            resolveAsset: resolve,
            // exactOptionalPropertyTypes：不用时整体省略，不塞 undefined。
            ...(onVideoElement
              ? { attachVideoElement: (el: HTMLVideoElement | null) => onVideoElement(element.id, el) }
              : {}),
            ...(videoPreload !== undefined ? { videoPreload } : {}),
          })
        ) : (
          <UnknownElementFallback type={element.type} />
        );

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
