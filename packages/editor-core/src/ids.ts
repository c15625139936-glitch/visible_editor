/**
 * 元素 id 发号（T26-c2）。
 *
 * 现状是三处各自为政：`scene.duplicate` 内部拼接 `${基座}-${i}`、`element.add` 要求
 * 调用方自带 id、`element-spec` 的 `createElement` 默认 `crypto.randomUUID()`。
 * 三条规则都对，但「合法 id 长什么样」散在三个包里——T15 编组与 T43 模板插入都要在
 * 「目标文档已有 id」之外找空位，必须收成一处。
 *
 * 两条铁律：
 * 1. **确定性**：同输入同输出，不留 `Date.now()` / 随机数。否则同一操作重放会产出不同
 *    文档，快照对比与 e2e 全部失效（`createElement` 的 randomUUID 只允许留在演示路径）。
 * 2. **与 schema 同口径**：1–64 字符、字符集 `[A-Za-z0-9_-]`（`packages/schema/src/common.ts` 的 `Id`）。
 */
import type { Doc, Element, Scene } from "@repo/schema";

/** 与 `Id` 的 `.max(64)` 对齐。 */
export const ID_MAX_LENGTH = 64;

const ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const FALLBACK_BASE = "el";
/** 复制场景的基座长度：56 + 1 + 3（下标三位，`LIMITS.elementsPerScene = 500`）≤ 64。 */
const DUP_BASE_LENGTH = 56;

/** 是否是 schema 认可的 id（`min(1)` + 正则 + `max(64)`）。 */
export function isValidElementId(value: string): boolean {
  return value.length >= 1 && value.length <= ID_MAX_LENGTH && ID_PATTERN.test(value);
}

/** 把任意提示串压成合法基座：非法字符折成 `-`、去首尾 `-`、超长截断、空则 `el`。 */
export function toIdBase(hint: string): string {
  const folded = hint.trim().replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return (folded || FALLBACK_BASE).slice(0, ID_MAX_LENGTH);
}

/** 在给定 id 集合之外找空位：`base`、`base-2`…；后缀变长时先截基座，总长不超 64 */
function pickFreeId(taken: ReadonlySet<string>, hint: string): string {
  const base = toIdBase(hint);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const suffix = `-${String(n)}`;
    const candidate = `${base.slice(0, ID_MAX_LENGTH - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * 在场景既有元素 id 之外找空位：`el`、`el-2`、`el-3`…
 *
 * 只保证**元素 id** 唯一——动画轨的 `targetId` 指向元素，跟着元素走，不需要独立发号。
 */
export function uniqueElementId(scene: Scene, hint: string = FALLBACK_BASE): string {
  return pickFreeId(new Set(scene.elements.map((item) => item.id)), hint);
}

/**
 * 场景 id 发号（T43-d）：在同一份文档的既有场景 id 之外找空位。
 *
 * 元素与场景的发号规则是同一条（`Id` 上限、`[A-Za-z0-9_-]`、`-2` 递增），差别只在
 * 「拿谁的 id 集合」。`scene.add` 会把场景 id 查重在**全文档**上，所以插入模板
 * 真正需要的只有这一维发号。
 */
export function uniqueSceneId(doc: Doc, hint: string = "scene"): string {
  return pickFreeId(new Set(doc.scenes.map((item) => item.id)), hint);
}

/**
 * 音频条 id 发号（TML-10）：在场景既有 cue id 之外找空位。
 *
 * 与元素 / 场景发号是同一条规则（`Id` 上限、`[A-Za-z0-9_-]`、`-2` 递增），
 * 差别只在"拿谁的 id 集合"——cue 的 id 只需**场景内**唯一（`Scene.superRefine`
 * 查的就是场景内重复）。
 */
export function uniqueAudioCueId(scene: Scene, hint: string = "cue"): string {
  return pickFreeId(new Set(scene.audio.map((cue) => cue.id)), hint);
}

/**
 * 复制场景时的元素 id 重映射（确定性）：`${newSceneId 前 56}-${下标}`。
 *
 * 不检查冲突是有意的：副本是**另一个场景**，元素 id 只需场景内唯一，而副本的元素全是
 * 新造的，天然空。返回 Map（旧 id → 新 id）供动画轨 `targetId` 重映射。
 */
export function duplicateElementIds(
  newSceneId: string,
  elements: readonly Element[],
): Map<string, string> {
  const base = newSceneId.slice(0, DUP_BASE_LENGTH);
  const map = new Map<string, string>();
  elements.forEach((item, index) => {
    map.set(item.id, `${base}-${String(index)}`);
  });
  return map;
}
