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

/**
 * 这条素材被哪些音频条引用（`CAN-01c`）。
 *
 * 为什么必须在 UI 层拦：`deleteAsset` 会把**库行与 Storage 对象一起删**，而 doc 里的 `src`
 * 是公开 URL。删掉之后作品照样能打开、时间轴上照样有那一块，只是播放时没有声音——
 * 这种"静默损坏"比直接报错恶劣得多，所以删除前要先把引用找出来。
 *
 * 匹配方式：URL 里含 `/<assetId>/` 这一段（`…/object/public/assets/<projectId>/<assetId>/<fileName>`）。
 * 不解析完整 URL，是因为 `src` 也可能被用户手填成任意地址——那种引用本来就不属于任何素材。
 */
export function assetReferences(
  doc: { readonly scenes: readonly { readonly id: string; readonly audio: readonly { readonly id: string; readonly src: string }[] }[] },
  assetId: string,
): { readonly sceneId: string; readonly cueId: string }[] {
  const needle = `/${assetId}/`;
  const hits: { sceneId: string; cueId: string }[] = [];
  for (const scene of doc.scenes) {
    for (const cue of scene.audio) {
      if (cue.src.includes(needle)) hits.push({ sceneId: scene.id, cueId: cue.id });
    }
  }
  return hits;
}
