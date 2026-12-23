/**
 * 素材 → 场景音频条（CAN-01b）。
 *
 * 这一层只做"能不能插、插在哪、插成什么样"的判断，**不碰网络、不碰 doc**。
 * 三条边界都在这里守，因为它们都属于"猜一个值会让用户以为成功"的场合：
 *
 * 1. **16 条上限**（`LIMITS.audioPerScene`）：满了就拒绝并说清先删一条，不静默替换任何一条；
 * 2. **素材时长未知**：直接拒绝。猜一个 3 秒会让时间轴上的块与真实音频对不上，
 *    而这种错在导出后才听得出来；
 * 3. **接在末尾会越界**：拒绝，不钳到场景末尾——钳了以后音频条"看起来放进去了"，
 *    实际尾段被吃掉，用户只能靠听才发现。
 */
import { LIMITS } from "@repo/schema";
import type { Element } from "@repo/schema";

export interface SceneAudioLike {
  readonly duration: number;
  readonly audio: readonly { readonly id: string; readonly start: number; readonly duration: number }[];
}

export interface AssetAudioLike {
  /** 素材库给的时长；未知（未转码/非音频）时为 undefined */
  readonly durationMs?: number | undefined;
}

export type InsertPlan =
  | {
      readonly ok: true;
      readonly cue: {
        readonly id: string;
        readonly src: string;
        readonly start: number;
        readonly duration: number;
        readonly volume: number;
        readonly loop: boolean;
        readonly fadeIn: number;
        readonly fadeOut: number;
      };
    }
  | { readonly ok: false; readonly reason: string };

/** 插入点：现有音频条里最靠后的那个末尾；没有音频就是 0（不往中间塞，避免盖住别人的声音） */
export function insertionStartMs(scene: SceneAudioLike): number {
  let end = 0;
  for (const cue of scene.audio) {
    const cueEnd = cue.start + cue.duration;
    if (cueEnd > end) end = cueEnd;
  }
  return end;
}

/**
 * 计划一次插入。`id` 由调用方用 `uniqueAudioCueId` 生成后带进来——
 * 与 `audio.add` 的口径一致：**包不产 id**，id 是 UI 层的职责。
 */
export function planAudioInsertion(input: {
  readonly scene: SceneAudioLike;
  readonly asset: AssetAudioLike;
  readonly src: string;
  readonly id: string;
}): InsertPlan {
  const { scene, asset, src, id } = input;

  if (scene.audio.length >= LIMITS.audioPerScene) {
    return {
      ok: false,
      reason: `本场景已有 ${String(LIMITS.audioPerScene)} 条音频（上限），先删一条再插`,
    };
  }

  const durationMs = asset.durationMs;
  if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs <= 0) {
    return {
      ok: false,
      reason: "素材时长未知（可能还没转码完），插入后时间轴会对不上，先等它显示时长再来",
    };
  }

  const duration = Math.round(durationMs);
  const start = insertionStartMs(scene);
  if (start + duration > scene.duration) {
    return {
      ok: false,
      reason: `接在末尾需要到 ${String(start + duration)}ms，场景只有 ${String(scene.duration)}ms——先把场景拉长，或删掉尾部音频再插`,
    };
  }

  return {
    ok: true,
    cue: { id, src, start, duration, volume: 1, loop: false, fadeIn: 0, fadeOut: 0 },
  };
}

/** 面板上的时长读法：整数秒；未知时长显示"—"而不是 0，0 会被读成"没有声音" */
export function assetDurationLabel(durationMs: number | undefined): string {
  if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs <= 0) return "—";
  const seconds = durationMs / 1000;
  return `${seconds >= 10 ? String(Math.round(seconds)) : seconds.toFixed(1)}s`;
}

/** 字节读法：KB 保留一位，MB 保留一位；UI 里不给 B 数字（素材库这一屏不需要精确字节） */
export function assetSizeLabel(byteSize: number): string {
  if (!Number.isFinite(byteSize) || byteSize <= 0) return "—";
  if (byteSize >= 1024 * 1024) return `${(byteSize / (1024 * 1024)).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(byteSize / 1024))}KB`;
}

/** 引用检查只需要的元素形状：任何带 `src` / `poster` 的元素（当前是图片与视频） */
export interface ElementRefSource {
  readonly id: string;
  readonly type: string;
  readonly src?: string | undefined;
  /** 视频封面（`poster`）：它也是库里的一条素材，同样要拦住 */
  readonly poster?: string | undefined;
}

export interface SceneRefSource {
  readonly id: string;
  readonly audio: readonly { readonly id: string; readonly src: string }[];
  readonly elements: readonly ElementRefSource[];
}

export interface DocRefSource {
  readonly scenes: readonly SceneRefSource[];
}

export interface AssetRef {
  /** 引用所在的场景 id（定位用，不给人看） */
  readonly sceneId: string;
  /** 引用位置的 id：音频条 id 或元素 id */
  readonly refId: string;
  /** 人读的位置说法，例如「场景 2 的图片」 */
  readonly label: string;
}

const ELEMENT_WORD: Readonly<Record<string, string>> = {
  image: "图片",
  video: "视频",
  text: "文字",
  shape: "形状",
};

/**
 * 这条素材被文档里哪些地方引用（`CAN-01c`，T38-b 起扩到图片/视频/视频封面）。
 *
 * 为什么必须在 UI 层拦：`deleteAsset` 会把**库行与 Storage 对象一起删**，而 doc 里的 `src`
 * 是公开 URL。删掉之后作品照样能打开、时间轴/画布上照样有那一块，只是没有声音、图不显示——
 * 这种"静默损坏"比直接报错恶劣得多，所以删除前要先把引用找出来。
 *
 * 为什么从"只扫音频"改成"扫全部元素"：第一版只查 `scene.audio[].src`，于是删一张正在画布上
 * 用的图不会被拦——而画布图恰恰是最容易被删错的一类（用户按名字认图，名字可能重复）。
 *
 * 匹配方式：URL 里含 `/<assetId>/` 这一段（`…/object/public/assets/<projectId>/<assetId>/<fileName>`）。
 * 不解析完整 URL，是因为 `src` 也可能被用户手填成任意地址——那种引用本来就不属于任何素材。
 * 不去按 `type` 白名单过滤：直接读每个元素的 `src`/`poster`，将来加入新的媒体元素类型
 * 只要字段同名就自动被覆盖，不用回头改这里。
 */
export function assetReferences(doc: DocRefSource, assetId: string): AssetRef[] {
  const needle = `/${assetId}/`;
  const hits: AssetRef[] = [];
  doc.scenes.forEach((scene, index) => {
    const at = `场景 ${String(index + 1)}`;
    for (const cue of scene.audio) {
      if (cue.src.includes(needle)) {
        hits.push({ sceneId: scene.id, refId: cue.id, label: `${at} 的音频条` });
      }
    }
    for (const element of scene.elements) {
      const word = ELEMENT_WORD[element.type] ?? "元素";
      if (element.src?.includes(needle) === true) {
        hits.push({ sceneId: scene.id, refId: element.id, label: `${at} 的${word}` });
      }
      if (element.poster?.includes(needle) === true) {
        hits.push({ sceneId: scene.id, refId: element.id, label: `${at} 的${word}封面` });
      }
    }
  });
  return hits;
}

/* ------------------------------------------------------------------ *
 * T38-b：图片 / 视频插入画布
 *
 * 与音频的区别：音频沿时间轴排布（只关心 start/duration），图片/视频占画布面积
 * （关心 0–1 相对坐标下的比例）。所以这里多一个"装框"步骤，纯几何，可脱 DOM 测。
 * ------------------------------------------------------------------ */

/** 装入画布时四周留白：80% 是最不容易撞到画布边缘的比例，也留出给人手动调的空间 */
export const INSERT_BOX_RATIO = 0.8;

/** 0–1 的相对矩形（与 `Transform` 的 x/y/width/height 同口径） */
export interface InsertRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * 把 `assetWidth × assetHeight` 的素材等比装进画布 `INSERT_BOX_RATIO` 的框里，居中。
 *
 * **全程在像素里算，最后才换算成 0–1**。这是本函数第一版的 bug 所在：当时直接用
 * "相对值"当宽高（`width=ratio`、`height=ratio*canvasAspect/assetAspect`），但
 * `toPixelRect` 的 `height` 是 `height × canvas.width`（尺寸只按画布宽取等比），
 * 于是同一组相对值在 1920×1080 上渲染成 1536×1536——正方形被拉成横条并溢出画布底边。
 * 相对值的 `height` 根本不是"占画布高的比例"，拿它和 `ratio`（占画布宽的比例）直接比
 * 大小，比较的两边不是同一个量。
 *
 * 正确口径：
 *   frameW = ratio·canvasW, frameH = ratio·canvasH（像素）
 *   s = min(frameW/aw, frameH/ah)
 *   W = aw·s, H = ah·s（像素）→ width = W/canvasW，height = H/canvasW
 *   x = (canvasW−W)/2/canvasW，y = (canvasH−H)/2/canvasH（位置各按各轴）
 *
 * 返回 `null` 的情形：素材宽高有 0 或非有限数（老素材、解码失败）。**不猜 16:9**——
 * 猜出来的框会把竖图硬拉成横的，用户只会觉得"这编辑器坏了"。
 */
export function fitRect(
  assetWidth: number,
  assetHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  ratio: number = INSERT_BOX_RATIO,
): InsertRect | null {
  if (!(assetWidth > 0) || !(assetHeight > 0)) return null;
  if (!(canvasWidth > 0) || !(canvasHeight > 0)) return null;
  if (!(ratio > 0) || ratio > 1) return null;
  const frameWidth = ratio * canvasWidth;
  const frameHeight = ratio * canvasHeight;
  /**
   * 第三条约束来自 schema 而不是几何：`Transform.height` 上限是 1，而 `height` 是"×画布宽"
   * 的相对值，所以**像素高度不能超过画布宽**。竖画布（h > w）上这条比 80% 框更紧：
   * 1080×1920 画布放 9:16 素材，只按 80% 框算会得到 height = 1536/1080 = 1.42，
   * 一提交就被 schema 拒。一起进 min 才不会算出一个存不下的框。
   */
  const heightCapPx = canvasWidth;
  const scale = Math.min(frameWidth / assetWidth, frameHeight / assetHeight, heightCapPx / assetHeight);
  const pixelWidth = assetWidth * scale;
  const pixelHeight = assetHeight * scale;
  return {
    x: (canvasWidth - pixelWidth) / 2 / canvasWidth,
    y: (canvasHeight - pixelHeight) / 2 / canvasHeight,
    // schema 要求 width/height ∈ [0.001, 1]：极端细长的图不能因为四舍五入变成 0
    width: clampRatio(pixelWidth / canvasWidth),
    height: clampRatio(pixelHeight / canvasWidth),
  };
}

function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return 0.001;
  return Math.min(1, Math.max(0.001, value));
}

export interface SceneElementLike {
  readonly duration: number;
  readonly elements: readonly { readonly id: string; readonly zIndex: number }[];
}

export interface CanvasLike {
  readonly width: number;
  readonly height: number;
}

export interface AssetMediaLike {
  readonly mimeType: string;
  readonly width: number;
  readonly height: number;
  readonly durationMs?: number | undefined;
}

export type MediaInsertPlan =
  | { readonly ok: true; readonly element: Element }
  | { readonly ok: false; readonly reason: string };

/**
 * 计划一次"图片/视频插入当前场景"。返回的是 `element.add` 需要的那条元素（不带副作用）。
 *
 * 三条拒绝，理由都属于"猜了就会让人以为成功"：
 * - 不是图片/视频：不该走到这里（面板只对这两类开按钮），但函数自己也要守住；
 * - 素材宽高为 0：装框算不出来，硬塞一个 1:1 会显示成被压扁的图；
 * - 元素数到顶：`LIMITS.elementsPerScene`（500）满了还静默加进去，保存时会被 schema 拒。
 *
 * 时长取**场景全长**（`0 → scene.duration`）：插入的图片默认整段可见，
 * 视频同理整段循环播放——想要"只出现 3 秒"是动画面板的事，不是插入该猜的。
 */
export function planMediaInsertion(input: {
  readonly scene: SceneElementLike;
  readonly canvas: CanvasLike;
  readonly asset: AssetMediaLike;
  readonly src: string;
  readonly id: string;
}): MediaInsertPlan {
  const { scene, canvas, asset, src, id } = input;
  const isImage = asset.mimeType.startsWith("image/");
  const isVideo = asset.mimeType.startsWith("video/");
  if (!isImage && !isVideo) {
    return { ok: false, reason: "只有图片和视频能插进画布，音频请走「插入当前场景」" };
  }
  if (scene.elements.length >= LIMITS.elementsPerScene) {
    return {
      ok: false,
      reason: `本场景已有 ${String(LIMITS.elementsPerScene)} 个元素（上限），先删一个再插`,
    };
  }
  const rect = fitRect(asset.width, asset.height, canvas.width, canvas.height);
  if (rect === null) {
    return {
      ok: false,
      reason: "这条素材没有像素尺寸（老素材或解码失败），算不出装框比例——删掉重传一次即可",
    };
  }
  const zIndex = scene.elements.reduce((max, el) => Math.max(max, el.zIndex), 0) + 1;
  const base = {
    id,
    src,
    fit: "contain" as const,
    transform: { ...rect, rotation: 0 },
    timing: { start: 0, duration: scene.duration },
    zIndex,
    opacity: 1,
    hidden: false,
    locked: false,
  };
  return {
    ok: true,
    // 视频默认静音：图片/视频插进来先让画面成立，声音归时间轴的音频条管，
    // 否则一插视频就有声，用户会以为音频条失效
    element: isImage ? { ...base, type: "image" } : { ...base, type: "video", muted: true, loop: false, volume: 1 },
  };
}
