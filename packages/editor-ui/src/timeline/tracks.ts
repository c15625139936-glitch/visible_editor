/**
 * 三层轨道数据（T28-a）。
 *
 * L1 一条轨横向排全部场景；L2 只在选中场景的区间内展开（图层 / 音频 / 关键帧），
 * L3 是贯穿全篇的全局轨——schema 只有 `scene.audio`，没有文档级音频字段，
 * 所以这里只给一条空轨，不把某条场景音频"借"上来冒充全局声音（那是伪造数据）。
 *
 * 纯函数：不读 React，不读 clock。
 */
import type { AnimatableProperty, Doc, Element } from "@repo/schema";
import { MIN_BLOCK_WIDTH_PX, msToPx, sceneStarts, type TimelineWindow } from "./layout";

export type LaneId = "L1" | "L2" | "L3";
export type BlockKind = "scene" | "element" | "audio" | "keyframe";

export const L1_ROW_KEY = "L1";
export const L3_LABEL = "L3 全局轨（无文档级音频）";
export const L3_ROW_KEY = "L3:global";

export interface TimelineRow {
  readonly key: string;
  readonly lane: LaneId;
  readonly label: string;
  /** 所属场景；L1 / L3 行为 undefined */
  readonly sceneId?: string | undefined;
  /** 关键帧行专用：这一行画的是哪个属性（元素行/音频行为 undefined） */
  readonly keyframeProperty?: AnimatableProperty | undefined;
  /** 关键帧行专用：挂靠的元素 id */
  readonly elementId?: string | undefined;
}

export interface TimelineBlock {
  readonly id: string;
  readonly lane: LaneId;
  readonly rowKey: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly label: string;
  readonly kind: BlockKind;
  readonly sceneId?: string | undefined;
  readonly elementId?: string | undefined;
  readonly audioId?: string | undefined;
  readonly keyframeIndex?: number | undefined;
  readonly property?: string | undefined;
  readonly sceneStartMs?: number | undefined;
}

export interface TrackSet {
  readonly rows: readonly TimelineRow[];
  readonly blocks: readonly TimelineBlock[];
}

export interface PlacedBlock {
  readonly block: TimelineBlock;
  readonly leftPx: number;
  readonly widthPx: number;
}

function elementLabel(element: Element): string {
  return element.name ?? element.type;
}

export function buildTracks(doc: Doc, selectedSceneId: string): TrackSet {
  const starts = sceneStarts(doc.scenes);
  const rows: TimelineRow[] = [{ key: L1_ROW_KEY, lane: "L1", label: "场景轨" }];
  const blocks: TimelineBlock[] = [];

  doc.scenes.forEach((scene, index) => {
    const startMs = starts[index] ?? 0;
    blocks.push({
      id: `scene:${scene.id}`,
      lane: "L1",
      rowKey: L1_ROW_KEY,
      startMs,
      endMs: startMs + scene.duration,
      label: scene.name,
      kind: "scene",
      sceneId: scene.id,
      sceneStartMs: startMs,
    });
  });

  const selectedIndex = doc.scenes.findIndex((scene) => scene.id === selectedSceneId);
  const selected = selectedIndex < 0 ? undefined : doc.scenes[selectedIndex];

  if (selected !== undefined) {
    const sceneStartMs = starts[selectedIndex] ?? 0;

    selected.elements.forEach((element) => {
      const rowKey = `L2:${element.id}`;
      rows.push({
        key: rowKey,
        lane: "L2",
        label: elementLabel(element),
        sceneId: selected.id,
        elementId: element.id,
      });

      const startMs = sceneStartMs + element.timing.start;
      blocks.push({
        id: `element:${element.id}`,
        lane: "L2",
        rowKey,
        startMs,
        endMs: startMs + element.timing.duration,
        label: elementLabel(element),
        kind: "element",
        sceneId: selected.id,
        elementId: element.id,
        sceneStartMs,
      });

      selected.animations.forEach((track) => {
        if (track.targetId !== element.id) return;
        const keyframeRowKey = `L2:${element.id}:kf:${track.property}`;
        rows.push({
          key: keyframeRowKey,
          lane: "L2",
          label: `关键帧 ${track.property}`,
          sceneId: selected.id,
          elementId: element.id,
          keyframeProperty: track.property,
        });
        track.keyframes.forEach((keyframe, keyframeIndex) => {
          const atMs = startMs + keyframe.t;
          blocks.push({
            id: `kf:${element.id}:${track.property}:${String(keyframeIndex)}`,
            lane: "L2",
            rowKey: keyframeRowKey,
            startMs: atMs,
            endMs: atMs,
            label: `${track.property} ${String(keyframe.value)}`,
            kind: "keyframe",
            sceneId: selected.id,
            elementId: element.id,
            keyframeIndex,
            property: track.property,
            sceneStartMs,
          });
        });
      });
    });

    selected.audio.forEach((cue, cueIndex) => {
      const rowKey = `L2:audio:${cue.id}`;
      rows.push({ key: rowKey, lane: "L2", label: `音频 ${String(cueIndex + 1)}` });
      const startMs = sceneStartMs + cue.start;
      blocks.push({
        id: `audio:${cue.id}`,
        lane: "L2",
        rowKey,
        startMs,
        endMs: startMs + cue.duration,
        label: `音频 ${String(cueIndex + 1)}`,
        kind: "audio",
        sceneId: selected.id,
        audioId: cue.id,
        sceneStartMs,
      });
    });
  }

  rows.push({ key: L3_ROW_KEY, lane: "L3", label: L3_LABEL });
  return { rows, blocks };
}

/**
 * 虚拟化：只返回与窗口相交的块。
 * 两端闭包判定——开始早于窗口末、结束晚于窗口初即算相交；边界上的块
 * （endMs === window.startMs）保留，避免滚动时边缘块闪进闪出。
 */
export function placeBlocks(
  blocks: readonly TimelineBlock[],
  window: TimelineWindow,
  pxPerMs: number,
  minWidthPx: number = MIN_BLOCK_WIDTH_PX,
): PlacedBlock[] {
  const placed: PlacedBlock[] = [];
  for (const block of blocks) {
    if (block.endMs < window.startMs || block.startMs > window.endMs) continue;
    placed.push({
      block,
      leftPx: Math.round(msToPx(block.startMs, pxPerMs)),
      widthPx: Math.max(minWidthPx, Math.round(msToPx(block.endMs - block.startMs, pxPerMs))),
    });
  }
  return placed;
}
