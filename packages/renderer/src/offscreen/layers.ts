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
 * `mediaOffsetMs` / `rate` 是**探针旋钮**：整体错开 seek 目标、整体改倍速，
 * 用来做反证（CHG-040 A6.3）。生产接线不传，此时元素的 `mediaIn` / `rate`
 * 才说了算（E-04）。两者语义是**叠加**而不是覆盖：
 *
 * - 偏移加起来：`mediaOffsetMs + element.mediaIn`——探针要的是"在作者设的起点上
 *   再错开 N 毫秒"，直接覆盖会让探针在设了 in 点的层上失去意义。
 * - 速率则用探针覆盖作者值：倍速是比例，两个比例相乘没有任何测试会用到，
 *   而"把整层按住 1× 走一遍再比对"是更可读的反证。
 */
export interface LayersForOptions {
  /** 整层 seek 目标的额外偏移（毫秒），默认 0；仅用于探针反证 */
  readonly mediaOffsetMs?: number;
  /** 播放倍速覆盖，默认不覆盖（用元素的 `rate`）；仅用于探针反证 */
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
  const extraOffsetMs = options.mediaOffsetMs ?? 0;
  const rateOverride = options.rate;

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
      /**
       * 素材内终点：`mediaOut` 是**不含**的上界，直接进池后由 `frameFor` 与
       * `duration` 取最小值判越界——池对"越界"的既有语义正是"显式空白、绝不回退
       * 到上一帧"，正好是 in/out 想要的效果，所以这里不 clamp、不另做判断。
       * 非法值（NaN / 负 / 与 in 相同）当没写：schema 已在 `Doc` 层拒掉
       * `mediaOut <= mediaIn`，走到这里的只可能是老数据或被手工改坏的 JSON。
       */
      const mediaOut = element.mediaOut;
      const mediaIn = element.mediaIn ?? 0;
      layers.push({
        layerId: element.id,
        src: element.src,
        layerStartMs: startMs + element.timing.start,
        mediaOffsetMs: mediaIn + extraOffsetMs,
        rate: rateOverride ?? element.rate ?? 1,
        ...(mediaOut !== undefined && Number.isFinite(mediaOut) && mediaOut > mediaIn
          ? { mediaEndMs: mediaOut }
          : {}),
        zIndex: element.zIndex,
      });
    }
    return layers;
  };
}
