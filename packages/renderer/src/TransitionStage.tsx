/**
 * 转场合成（PRD A-05）。
 *
 * 一个组件、两棵 `<SceneRenderer>`：上一幕（定格在终帧）与新一幕（实时）叠在同一个
 * 画布盒里，按 `kind` + `progress` 各加一层 CSS 变换。播放页与导出**共用这一个组件**，
 * 这是 P5（导出帧 === 播放帧）在转场上也成立的前提——两处各写一套变换，必然漂。
 *
 * 为什么用 CSS transform 而不是逐像素合成：两层各自是完整的场景树（含文字、图片、
 * 视频占位），像素级合成等于自己再写一遍渲染管线。CSS 变换交给浏览器的合成器，
 * 播放页与 `renderToStaticMarkup` → 光栅化的导出路径拿到的是**同一份 inline style**，
 * 所以两边结果一致。
 *
 * 变换口径（`progress` 0→1）：
 *
 * | kind | 上一幕 | 新一幕 |
 * | --- | --- | --- |
 * | `fade` | 不动 | 透明度 0→1 |
 * | `push-left` | 左移 p×100% | 从右侧 100%→0 推入（新场景向左推） |
 * | `push-right` | 右移 p×100% | 从左 −100%→0 |
 * | `push-up` | 上移 p×100% | 从下方 100%→0 |
 * | `push-down` | 下移 p×100% | 从上方 −100%→0 |
 * | `zoom` | 不动 | scale 0.6→1 且透明度 0→1（从中心放大淡入） |
 * | `wipe` | 不动 | 从左向右揭示：裁掉右侧 (1−p)×100% |
 *
 * 位移用**百分比**而不是像素：百分比相对舞台自身尺寸，画布 1080 与导出 720 得到
 * 同一比例（与"坐标存 0–1 相对值"同一条纪律）。`push` 的两个方向必须同号相反，
 * 否则两层会朝同一侧走，看起来像画面整体平移而不是翻页。
 */
import type { CSSProperties, ReactNode } from "react";
import type { Canvas, Scene, TransitionKind } from "@repo/schema";
import { SceneRenderer, type RenderSnapshot } from "./SceneRenderer";

/** 一次转场合成所需的全部输入（`kind` 已排除 `none`） */
export interface TransitionInput {
  readonly kind: Exclude<TransitionKind, "none">;
  /** 0–1，线性，与 engine 的 `TransitionWindow.progress` 同义 */
  readonly progress: number;
  /** 上一幕的场景与"定格在终帧"的快照 */
  readonly fromScene: Scene;
  readonly fromSnapshot: RenderSnapshot;
}

/** 两层各自的 inline style（导出时会被 `renderToStaticMarkup` 原样写进标记） */
export interface TransitionLayerStyles {
  readonly from: CSSProperties;
  readonly to: CSSProperties;
}

/** 舞台盒：两层都绝对定位铺满，`overflow: hidden` 让推入的层不溢出到舞台外 */
const STAGE_BASE: CSSProperties = {
  position: "relative",
  overflow: "hidden",
};

const LAYER_BASE: CSSProperties = {
  position: "absolute",
  inset: 0,
  // 位移用合成器：播放页每帧改 style 时不会触发重排
  willChange: "transform, opacity, clip-path",
};

/** 数值收敛到 4 位：避免 style 里出现 `33.33333333333333%` 这种噪声，便于用例断言 */
function px(ratio: number): string {
  return `${String(Math.round(ratio * 10000) / 100)}%`;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * 算两层样式。**纯函数且单独导出**：转场最容易错的地方是方向符号与"谁动谁不动"，
 * 而这些都能在用例里断言成具体字符串，不必渲染组件。
 */
export function transitionLayerStyles(
  kind: TransitionInput["kind"],
  rawProgress: number,
): TransitionLayerStyles {
  const p = clamp01(rawProgress);
  switch (kind) {
    case "fade":
      return { from: {}, to: { opacity: p } };
    case "push-left":
      // 新场景从右边进来，把旧场景往左推出去
      return {
        from: { transform: `translate3d(${px(-p)}, 0, 0)` },
        to: { transform: `translate3d(${px(1 - p)}, 0, 0)` },
      };
    case "push-right":
      return {
        from: { transform: `translate3d(${px(p)}, 0, 0)` },
        to: { transform: `translate3d(${px(p - 1)}, 0, 0)` },
      };
    case "push-up":
      // 新场景从下方推入 → 旧场景向上走
      return {
        from: { transform: `translate3d(0, ${px(-p)}, 0)` },
        to: { transform: `translate3d(0, ${px(1 - p)}, 0)` },
      };
    case "push-down":
      return {
        from: { transform: `translate3d(0, ${px(p)}, 0)` },
        to: { transform: `translate3d(0, ${px(p - 1)}, 0)` },
      };
    case "zoom":
      // 0.6 → 1：再小会让新场景像"从远处飞来"，0.6 起放大到原尺寸观感最接近 PPT
      return {
        from: {},
        to: {
          transform: `scale(${String(Math.round((0.6 + 0.4 * p) * 10000) / 10000)})`,
          opacity: p,
        },
      };
    case "wipe":
      // 从左向右揭示：裁掉右边 (1-p)
      return { from: {}, to: { clipPath: `inset(0 ${px(1 - p)} 0 0)` } };
  }
}

export interface TransitionStageProps {
  readonly input: TransitionInput;
  /** 新一幕的场景与快照（上一幕在 `input` 里） */
  readonly scene: Scene;
  readonly snapshot: RenderSnapshot;
  readonly canvas: Canvas;
  /** 编辑画布用 false：静态画布不播动画（与 SceneRenderer 同义） */
  readonly animate?: boolean;
  readonly resolveAsset?: (url: string) => string;
  readonly videoPreload?: "none" | "metadata" | "auto";
}

export function TransitionStage(props: TransitionStageProps): ReactNode {
  const { input, scene, snapshot, canvas } = props;
  const styles = transitionLayerStyles(input.kind, input.progress);
  // 上一幕先画、新一幕后画：fade / zoom / wipe 都靠新一层的透明度或裁切盖住旧层，
  // DOM 顺序反了就会变成"旧场景盖新场景"，而 wipe 恰好不会暴露这个错（裁的是新层）。
  return (
    <div
      data-role="transition-stage"
      data-kind={input.kind}
      data-progress={String(Math.round(clamp01(input.progress) * 10000) / 10000)}
      style={{ ...STAGE_BASE, width: canvas.width, height: canvas.height }}
    >
      <div data-role="transition-from" style={{ ...LAYER_BASE, ...styles.from }}>
        <SceneRenderer
          scene={input.fromScene}
          snapshot={input.fromSnapshot}
          canvas={canvas}
          {...(props.animate === undefined ? {} : { animate: props.animate })}
          {...(props.resolveAsset === undefined ? {} : { resolveAsset: props.resolveAsset })}
          {...(props.videoPreload === undefined ? {} : { videoPreload: props.videoPreload })}
        />
      </div>
      <div data-role="transition-to" style={{ ...LAYER_BASE, ...styles.to }}>
        <SceneRenderer
          scene={scene}
          snapshot={snapshot}
          canvas={canvas}
          {...(props.animate === undefined ? {} : { animate: props.animate })}
          {...(props.resolveAsset === undefined ? {} : { resolveAsset: props.resolveAsset })}
          {...(props.videoPreload === undefined ? {} : { videoPreload: props.videoPreload })}
        />
      </div>
    </div>
  );
}
