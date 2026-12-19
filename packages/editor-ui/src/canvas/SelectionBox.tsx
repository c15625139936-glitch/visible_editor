/**
 * 选中框（T19 / T16-d / T16-e2）。
 *
 * 只在编辑态出现：播放页不挂它（01 第 6 节：播放页不许为了渲染去拉 editor-ui）。
 * 它画的是**选中状态的壳**，不是元素内容——元素长什么样永远由 `<SceneRenderer>` 决定，
 * 所以本文件里不会出现任何元素样式，只有选中框自己的描边与手柄。
 *
 * 缩放补偿：本组件挂在视口的画布面里面，外面那层 CSS `scale()` 会把线一起放大，
 * 于是描边宽度取 `1 / scale`、手柄边长取 `HANDLE_SCREEN_PX / scale`，
 * 屏幕上看始终是 1px 线、8px 方块。缩放后 SVG 的 user unit 就是画布 px，
 * 位置与尺寸仍直接用 `PixelRect`，不在这里二次换算。
 *
 * 8 个缩放手柄按矩形摆（四角 + 四边中点），另有一个**旋转手柄**挂在顶边中点上方
 * （`T16-e2`）：拖它 = 绕元素中心转，`rect.rotation` 由宿主预览/落库，本组件只算角度。
 * 整块 `pointer-events: none`：命中仍由 ElementLayer 的元素容器负责，只有手柄自己开命中区。
 */
import { useRef } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import type { HandleAnchor } from "./resize";
import type { PixelRect } from "@repo/renderer";
import { angleFromCenter, rotationFromDrag } from "./rotate";

/** 手柄在屏幕上的边长（屏幕 px）；除以倍率才是 SVG 里的 user unit */
const HANDLE_SCREEN_PX = 8;

/** 旋转手柄的直径与它离框顶的距离（屏幕 px） */
const ROTATE_HANDLE_SCREEN_PX = 10;
const ROTATE_HANDLE_GAP_SCREEN_PX = 24;

/** 8 个锚点：四角 + 四边中点，用比例描述，落在矩形上不依赖具体尺寸 */
const HANDLE_ANCHORS: readonly { fx: 0 | 0.5 | 1; fy: 0 | 0.5 | 1 }[] = [
  { fx: 0, fy: 0 },
  { fx: 0.5, fy: 0 },
  { fx: 1, fy: 0 },
  { fx: 1, fy: 0.5 },
  { fx: 1, fy: 1 },
  { fx: 0.5, fy: 1 },
  { fx: 0, fy: 1 },
  { fx: 0, fy: 0.5 },
];

export interface ResizeDragPayload {
  /** 哪个手柄在动（0 / 0.5 / 1 两个轴） */
  readonly anchor: HandleAnchor;
  /** 屏幕 px 位移；除以 scale 与画布尺寸的换算归宿主 */
  readonly dxPx: number;
  readonly dyPx: number;
  /** Alt = 关掉边缘吸附（宿主用） */
  readonly altKey: boolean;
  /** Shift = 解锁等比（T51：图片默认按住比例缩，Shift 才允许自由拉伸） */
  readonly shiftKey: boolean;
  readonly phase: "move" | "end";
}

/** 旋转手柄拖动：`rotation` 是算好的目标角度（度，**未吸附**），吸附与落库归宿主 */
export interface RotateDragPayload {
  readonly rotation: number;
  readonly shiftKey: boolean;
  readonly phase: "move" | "end";
}

export interface SelectionBoxProps {
  /** 缩放手柄拖动回调；不给就是纯展示（缩放手柄不可点） */
  onResizeDrag?: ((payload: ResizeDragPayload) => void) | undefined;
  /** 旋转手柄拖动回调；不给就只画不点（播放页与只读态） */
  onRotateDrag?: ((payload: RotateDragPayload) => void) | undefined;
  /** 选中元素的像素矩形（来自 @repo/renderer 的 toPixelRect，本组件不再算几何） */
  rect: PixelRect;
  /** 显示倍率，只用于线宽与手柄尺寸的补偿 */
  scale: number;
}

export function SelectionBox(props: SelectionBoxProps): ReactNode {
  const { rect, scale, onResizeDrag, onRotateDrag } = props;
  const strokeWidth = 1 / scale;
  const handleSize = HANDLE_SCREEN_PX / scale;
  const handleHalf = handleSize / 2;
  const rotateSize = ROTATE_HANDLE_SCREEN_PX / scale;
  const rotateGap = ROTATE_HANDLE_GAP_SCREEN_PX / scale;

  const boxRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ anchor: HandleAnchor; x: number; y: number } | null>(null);
  /** 旋转拖拽的起点：中心与起始角度；中心在旋转下不变，按下时取一次就够 */
  const rotateRef = useRef<{
    center: { x: number; y: number };
    startAngle: number;
    startRotation: number;
  } | null>(null);

  function down(event: ReactPointerEvent<SVGRectElement>, anchor: HandleAnchor): void {
    if (onResizeDrag === undefined) return;
    // 手柄在选中框里，pointerdown 会冒到画布容器被当成「点空白取消选中」
    event.stopPropagation();
    event.preventDefault();
    dragRef.current = { anchor, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: ReactPointerEvent<SVGRectElement>): void {
    const drag = dragRef.current;
    if (drag === null) return;
    event.stopPropagation();
    onResizeDrag?.({
      anchor: drag.anchor,
      dxPx: event.clientX - drag.x,
      dyPx: event.clientY - drag.y,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      phase: "move",
    });
  }

  function up(event: ReactPointerEvent<SVGRectElement>): void {
    const drag = dragRef.current;
    if (drag === null) return;
    dragRef.current = null;
    event.stopPropagation();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    onResizeDrag?.({
      anchor: drag.anchor,
      dxPx: event.clientX - drag.x,
      dyPx: event.clientY - drag.y,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      phase: "end",
    });
  }

  /** 旋转：按下时取「中心 + 起始角度 + 起始 rotation」，之后只算角度差 */
  function rotateDown(event: ReactPointerEvent<SVGCircleElement>): void {
    if (onRotateDrag === undefined) return;
    event.stopPropagation();
    event.preventDefault();
    const box = boxRef.current;
    if (box === null) return;
    const r = box.getBoundingClientRect();
    const center = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    rotateRef.current = {
      center,
      startAngle: angleFromCenter(center, { x: event.clientX, y: event.clientY }),
      startRotation: rect.rotation,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function rotateMove(event: ReactPointerEvent<SVGCircleElement>): void {
    const drag = rotateRef.current;
    if (drag === null) return;
    event.stopPropagation();
    const now = angleFromCenter(drag.center, { x: event.clientX, y: event.clientY });
    onRotateDrag?.({
      rotation: rotationFromDrag(drag.startRotation, drag.startAngle, now),
      shiftKey: event.shiftKey,
      phase: "move",
    });
  }

  function rotateUp(event: ReactPointerEvent<SVGCircleElement>): void {
    const drag = rotateRef.current;
    if (drag === null) return;
    rotateRef.current = null;
    event.stopPropagation();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const now = angleFromCenter(drag.center, { x: event.clientX, y: event.clientY });
    onRotateDrag?.({
      rotation: rotationFromDrag(drag.startRotation, drag.startAngle, now),
      shiftKey: event.shiftKey,
      phase: "end",
    });
  }

  /** 手柄光标：角上斜双箭头，边中点单轴 */
  function cursorOf(anchor: HandleAnchor): "ns-resize" | "ew-resize" | "nwse-resize" | "nesw-resize" {
    if (anchor.fx === 0.5) return "ns-resize";
    if (anchor.fy === 0.5) return "ew-resize";
    return anchor.fx === anchor.fy ? "nwse-resize" : "nesw-resize";
  }

  // 盒子的布局尺寸 = 元素矩形；旋转与命中容器共用同一个 transform-origin 口径
  const boxStyle: CSSProperties = {
    position: "absolute",
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    transform: rect.rotation === 0 ? undefined : `rotate(${String(rect.rotation)}deg)`,
    transformOrigin: "center",
    pointerEvents: "none",
  };

  // SVG 铺满矩形并允许溢出：描边是居中的，手柄也骑在边界上，裁掉就成了半截线
  const svgStyle: CSSProperties = {
    position: "absolute",
    left: 0,
    top: 0,
    overflow: "visible",
  };

  return (
    <div ref={boxRef} data-role="ui-selection-box" className="ui-selection-box" style={boxStyle}>
      <svg
        className="ui-selection-box-svg"
        width={rect.width}
        height={rect.height}
        style={svgStyle}
        aria-hidden
      >
        <rect
          data-role="ui-selection-outline"
          x={0}
          y={0}
          width={rect.width}
          height={rect.height}
          fill="none"
          stroke="var(--color-accent)"
          strokeWidth={strokeWidth}
        />
        <rect
          data-role="ui-rotate-stem"
          x={rect.width / 2 - strokeWidth / 2}
          y={-rotateGap}
          width={strokeWidth}
          height={rotateGap}
          fill="var(--color-accent)"
        />
        <circle
          data-role="ui-rotate-handle"
          onPointerDown={rotateDown}
          onPointerMove={rotateMove}
          onPointerUp={rotateUp}
          onPointerCancel={rotateUp}
          style={{
            pointerEvents: onRotateDrag === undefined ? "none" : "auto",
            cursor: "grab",
          }}
          cx={rect.width / 2}
          cy={-rotateGap}
          r={rotateSize / 2}
          fill="var(--color-accent)"
        />
        {HANDLE_ANCHORS.map((anchor) => (
          <rect
            key={`${String(anchor.fx)}:${String(anchor.fy)}`}
            data-role="ui-selection-handle"
            onPointerDown={(event) => {
              down(event, anchor);
            }}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            style={{
              pointerEvents: onResizeDrag === undefined ? "none" : "auto",
              cursor: cursorOf(anchor),
            }}
            x={rect.width * anchor.fx - handleHalf}
            y={rect.height * anchor.fy - handleHalf}
            width={handleSize}
            height={handleSize}
            fill="var(--color-accent-contrast)"
            stroke="var(--color-accent)"
            strokeWidth={strokeWidth}
          />
        ))}
      </svg>
    </div>
  );
}
