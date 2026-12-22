/**
 * 时间轴条块的批量操作（`T-09`）：框选命中、批量平移、起点/终点对齐。
 *
 * 这一层只出命令、不碰 React（和 `intent-commands.ts` 同一条分工）：
 * 组件把「选中了哪些块、移了多少」交进来，这里换算成 `element.patch timing.start`。
 * 删除不在这里：删元素要走 `planElementRemoveMany` + 成组名册修剪（`planGroupPrune`），
 * 那是 app 层的既有入口，在这里再写一套会让两条删除路径的锁定判据漂移。
 */
import type { DocCommand } from "@repo/editor-core";
import type { Doc } from "@repo/schema";

export type BatchPlan =
  | { readonly ok: true; readonly commands: readonly DocCommand[] }
  | { readonly ok: false; readonly reason: string };

/** 框选用的矩形（内容坐标系，px） */
export interface MarqueeRect {
  readonly leftPx: number;
  readonly topPx: number;
  readonly rightPx: number;
  readonly bottomPx: number;
}

/** 参与框选的块矩形（内容坐标系，px） */
export interface MarqueeCandidate {
  readonly id: string;
  readonly leftPx: number;
  readonly widthPx: number;
  readonly topPx: number;
  readonly heightPx: number;
}

/**
 * 与矩形**相交**的块。用相交而不是全包含：条块常常比框住的区域长，
 * 要求全包含会让"框一片区域"这个动作几乎选不中任何东西。
 */
export function marqueeHitIds(
  candidates: readonly MarqueeCandidate[],
  rect: MarqueeRect,
): string[] {
  const left = Math.min(rect.leftPx, rect.rightPx);
  const right = Math.max(rect.leftPx, rect.rightPx);
  const top = Math.min(rect.topPx, rect.bottomPx);
  const bottom = Math.max(rect.topPx, rect.bottomPx);
  return candidates
    .filter((item) => {
      const itemRight = item.leftPx + item.widthPx;
      const itemBottom = item.topPx + item.heightPx;
      return item.leftPx < right && itemRight > left && item.topPx < bottom && itemBottom > top;
    })
    .map((item) => item.id);
}

interface Found {
  readonly id: string;
  readonly start: number;
  readonly duration: number;
}

function lookup(doc: Doc, sceneId: string, elementIds: readonly string[]): { sceneDuration: number; found: Found[] } | BatchPlan {
  const scene = doc.scenes.find((item) => item.id === sceneId);
  if (scene === undefined) return { ok: false, reason: `场景不存在：${sceneId}` };
  const found: Found[] = [];
  for (const id of elementIds) {
    const element = scene.elements.find((item) => item.id === id);
    if (element === undefined) return { ok: false, reason: `元素不在本场景：${id}` };
    found.push({ id, start: element.timing.start, duration: element.timing.duration });
  }
  if (found.length === 0) return { ok: false, reason: "先框选至少一个条块" };
  return { sceneDuration: scene.duration, found };
}

/**
 * 把"想要的起点"夹进 [0, 场景时长 - 自身时长] 并发命令。
 *
 * 比较对象是 `current`（元素**现在**的起点），不是 `start`（目标值）——写成
 * `next === item.start` 的话，目标值没被夹住时两边天然相等，所有命令都会被静默吞掉。
 */
function startCommands(
  sceneId: string,
  items: readonly { id: string; start: number; current: number; duration: number }[],
  sceneDuration: number,
): DocCommand[] {
  const commands: DocCommand[] = [];
  for (const item of items) {
    const limit = Math.max(0, sceneDuration - item.duration);
    const next = Math.max(0, Math.min(Math.round(item.start), limit));
    if (next === item.current) continue;
    commands.push({
      kind: "element.patch",
      sceneId,
      elementId: item.id,
      path: "timing.start",
      value: next,
    });
  }
  return commands;
}

/**
 * 批量平移。夹取是逐块的：块短就能多走一点，块长先顶到场景尾。
 * 一起平移时如果某一等分到边界，不做"整批停住"——那会让长块的边界拖住所有短块，
 * 用户看到的是"拖不动"，却看不出是哪个块卡住了。
 */
export function planShiftTiming(input: {
  readonly doc: Doc;
  readonly sceneId: string;
  readonly elementIds: readonly string[];
  readonly deltaMs: number;
}): BatchPlan {
  const base = lookup(input.doc, input.sceneId, input.elementIds);
  if ("ok" in base) return base;
  if (!Number.isFinite(input.deltaMs) || input.deltaMs === 0) {
    return { ok: false, reason: "位移为 0，没有要改的条块" };
  }
  const items = base.found.map((item) => ({
    id: item.id,
    duration: item.duration,
    current: item.start,
    start: item.start + Math.round(input.deltaMs),
  }));
  return { ok: true, commands: startCommands(input.sceneId, items, base.sceneDuration) };
}

/**
 * 对齐：`start` = 全部起点对齐到最早那个，`end` = 全部终点对齐到最晚那个。
 *
 * 为什么是"最早/最晚"而不是"第一个选中"：框选没有稳定的先后顺序（命中顺序取决于
 * 遍历次序），用"第一个"会让同样的框选出不同结果。最早/最晚是几何量，可复现。
 */
export function planAlignTiming(input: {
  readonly doc: Doc;
  readonly sceneId: string;
  readonly elementIds: readonly string[];
  readonly edge: "start" | "end";
}): BatchPlan {
  const base = lookup(input.doc, input.sceneId, input.elementIds);
  if ("ok" in base) return base;
  if (base.found.length < 2) return { ok: false, reason: "对齐至少要框选两个条块" };

  const target =
    input.edge === "start"
      ? Math.min(...base.found.map((item) => item.start))
      : Math.max(...base.found.map((item) => item.start + item.duration));

  const items = base.found.map((item) => ({
    id: item.id,
    duration: item.duration,
    current: item.start,
    start: input.edge === "start" ? target : target - item.duration,
  }));
  return { ok: true, commands: startCommands(input.sceneId, items, base.sceneDuration) };
}
