/**
 * T40 两列帧预算共用的基准文档（T40-b）。
 *
 * 三个常量不是随意取的，都是 schema 边界逼出来的（T40 实测）：
 * ① 元素 `timing.start + duration` 必须 <= 场景时长；
 * ② `transform` 分量必须 <= 1（写死 6 行网格时 180 元素把 y 推到 2.85 被拒）；
 * ③ 因此行数必须由元素数推导：`GRID_ROWS = ceil(N / 10)`，单元高 0.04。
 *
 * 两份 spec 各抄一份 makeDoc 的后果是「改了推导规则只改一处，另一处悄悄用旧规则造 doc」。
 */
export interface FrameBudgetDocOptions {
  /** 元素数：60 是判据档（>=50fps），120/180 是压力档 */
  readonly elements: number;
  readonly id: string;
  readonly title: string;
  /** 场景时长，必须 >= 最后一个元素的 start + duration */
  readonly sceneMs?: number;
}

const WIDTH = 1920;
const HEIGHT = 1080;
const GRID_COLS = 10;
const ELEMENT_MS = 6_000;
const STAGGER_MS = 10;

export function makeFrameBudgetDoc(options: FrameBudgetDocOptions): unknown {
  const elements = options.elements;
  const rows = Math.ceil(elements / GRID_COLS);
  const sceneMs = options.sceneMs ?? 12_000;
  if ((elements - 1) * STAGGER_MS + ELEMENT_MS > sceneMs) {
    throw new Error(`元素区间越界：${String((elements - 1) * STAGGER_MS + ELEMENT_MS)}ms > 场景 ${String(sceneMs)}ms`);
  }

  const items = Array.from({ length: elements }, (_unused, index) => {
    const col = index % GRID_COLS;
    const row = Math.floor(index / GRID_COLS);
    const base = {
      id: `e${String(index)}`,
      transform: { x: col / GRID_COLS + 0.005, y: row / rows + 0.005, width: 0.08, height: 0.04 },
      timing: { start: index * STAGGER_MS, duration: ELEMENT_MS },
    };
    return index % 2 === 0
      ? { ...base, type: "text", text: `元素 ${String(index)}`, style: { fontSize: 18, color: "#111111" } }
      : { ...base, type: "shape", shape: "rect", fill: "#3B82F6" };
  });

  return {
    version: 1,
    id: options.id,
    title: options.title,
    canvas: { width: WIDTH, height: HEIGHT, background: "#F7F7F7", fps: 30 },
    scenes: [{ id: "s1", name: "S1", duration: sceneMs, background: "#F7F7F7", elements: items }],
  };
}
