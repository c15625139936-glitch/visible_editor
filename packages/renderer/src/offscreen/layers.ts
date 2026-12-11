/**
 * doc → 视频层清单的唯一换算（T32 / CHG-041）。
 *
 * 池不认识 doc（T21 D1），`renderToCanvas` 也不从 doc 读字段（CHG-016 / C3），
 * 所以"哪些元素是本帧的视频层、它们的起点在全局时间轴的哪里"这件事必须有一个
 * **归属明确**的实现。此前它只活在两个探针页里各写一遍——预览一条路、导出探针一条
 * 路、app 接线第三条路，只要有一份把 `layerStartMs` 取成场景相对时间，导出与预览
 * 的视频层就静默分叉，而阶段 A 的 A1（比的是同一份快照）抓不到这种错。
 *
 * 本文件是全仓**唯一**一份这个换算：编辑画布预览、离屏导出、播放页都从这里拿。
 *
 * 三条口径：
 * - `layerStartMs` 是**全局**毫秒（场景起点累加 + `timing.start`），与 `plan(t)`
 *   的 `t` 同一时间轴，不是场景内相对时间。
 * - 层清单与 `t` 无关：某一帧"有哪些层"由快照决定，`t` 只是契约要求带上
 *   （`OffscreenVideoOptions.layersFor(t, target)`）。不读 `t` 是刻意的——
 *   媒体时间换算归池的 `plan`，这里做一次就说明换算漏了一层（见 CHG-016）。
 * - 只列 `visible` 的 video 元素；非 video、被时间区间挡掉的元素都不进清单。
 */
import type { Doc } from "@repo/schema";
import type { FrameTarget } from "../renderToCanvas";
import type { VideoLayerInput } from "../video-adapter";

/**
 * 换算的可选项。
 *
 * 这两个字段在 schema 里**目前不存在**（视频元素没有 mediaOffsetMs / rate），
 * 正常导出恒给 0 / 1。把它们开成入参只有一个理由：探针要用"把 seek 目标整体错开
 * 若干毫秒"做反证（CHG-040 A6.3），没有这个旋钮就只能再写一份换算，正是要防的事。
 * 生产接线不要传。
 */
export interface LayersForOptions {
  /** 整层 seek 目标的偏移（毫秒），默认 0；仅用于探针反证 */
  readonly mediaOffsetMs?: number;
  /** 播放倍速，默认 1 */
  readonly rate?: number;
}

/** 与 `OffscreenVideoOptions.layersFor` 同形状：宿主把它原样塞进导出接线 */
export type LayersFor = (t: number, target: FrameTarget) => readonly VideoLayerInput[];

/**
 * 绑一份 doc，返回池要的 `layersFor`。
 *
 * 场景起点在绑定时算一次（`doc.scenes` 首尾相接、累加 `duration`，与 engine 的
 * `locateFrame` 同口径），逐帧调用只做常数表查询——导出是 300 帧级的循环，
 * 每帧重扫一遍场景表等于把换算写成了 O(帧数 × 场景数)。
 *
 * @throws 当 `target.scene.id` 不在 `doc.scenes` 里。那是宿主接线错误（快照来自
 * 另一份文档），不静默给一张起点为 0 的错清单。
 */
export function makeLayersFor(doc: Doc, options: LayersForOptions = {}): LayersFor {
  const mediaOffsetMs = options.mediaOffsetMs ?? 0;
  const rate = options.rate ?? 1;

  const sceneStartMs = new Map<string, number>();
  let cursorMs = 0;
  for (const scene of doc.scenes) {
    sceneStartMs.set(scene.id, cursorMs);
    cursorMs += scene.duration;
  }

  return (_t, target) => {
    const startMs = sceneStartMs.get(target.scene.id);
    if (startMs === undefined) {
      throw new Error(
        `层清单换算失败：场景 ${target.scene.id} 不在文档的场景表里，无法确定它的全局起点`,
      );
    }

    const layers: VideoLayerInput[] = [];
    for (const resolved of target.snapshot.elements) {
      if (!resolved.visible) continue;
      const element = resolved.element;
      if (element.type !== "video") continue;
      layers.push({
        layerId: element.id,
        src: element.src,
        layerStartMs: startMs + element.timing.start,
        mediaOffsetMs,
        rate,
        zIndex: element.zIndex,
      });
    }
    return layers;
  };
}
