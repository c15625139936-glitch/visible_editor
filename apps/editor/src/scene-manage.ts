/**
 * 场景管理三条（`SCN-01`）：改名 / 复制 / 删除。
 *
 * 命令层从 `TML-10a` 前后就已备好 `scene.rename` / `scene.duplicate` / `scene.remove`，
 * 但界面一直没有入口（`AUD-01` 审计：三条都是"有命令无手势"）。这一层只做**判断**，
 * 不碰 doc、不碰命令；宿主（`SceneList`）负责把判断结果变成一条命令 + 一次历史。
 *
 * 三类"必须拒绝"，都是为了让失败可解释而不是让操作悄悄变形：
 * 1. **一条都不剩**：`DocSchema` 要求 `scenes.min(1)`，删到 0 会让整份文档非法；
 * 2. **名称为空 / 过长**：`Scene.name` 是 `min(1).max(120)`，撞上就是写库失败；
 * 3. **场景数到上限**：`LIMITS.scenes = 500`，复制会越界。
 */
import { LIMITS } from "@repo/schema";

export const SCENE_NAME_MAX = 120;

export interface SceneListItem {
  readonly id: string;
  readonly name: string;
}

export type RenamePlan =
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly reason: string }
  /** 与现名相同：不是错误，是"没有可提交的改动"——重复提交会在撤销栈里留空步 */
  | { readonly ok: "noop" };

/** 改名：去首尾空白、拒绝空、拒绝超长；与现名相同返回 `noop`（不产命令） */
export function planSceneRename(input: {
  readonly currentName: string;
  readonly nextName: string;
}): RenamePlan {
  const name = input.nextName.trim();
  if (name === "") return { ok: false, reason: "场景名不能为空" };
  if (name.length > SCENE_NAME_MAX) {
    return { ok: false, reason: `场景名最长 ${String(SCENE_NAME_MAX)} 字，现在 ${String(name.length)} 字` };
  }
  if (name === input.currentName) return { ok: "noop" };
  return { ok: true, name };
}

export type DuplicatePlan =
  | { readonly ok: true; readonly newSceneId: string; readonly name: string; readonly index: number }
  | { readonly ok: false; readonly reason: string };

/** 复制：新场景插在原场景**之后**；名字加「副本」并在必要时截断到合法长度 */
export function planSceneDuplicate(input: {
  readonly scenes: readonly SceneListItem[];
  readonly sceneId: string;
  readonly newSceneId: string;
}): DuplicatePlan {
  const index = input.scenes.findIndex((scene) => scene.id === input.sceneId);
  if (index < 0) return { ok: false, reason: "找不到要复制的场景" };
  if (input.scenes.length >= LIMITS.scenes) {
    return { ok: false, reason: `场景数已到上限 ${String(LIMITS.scenes)}，先删一条再复制` };
  }
  const source = input.scenes[index];
  if (source === undefined) return { ok: false, reason: "找不到要复制的场景" };
  // 后缀单独截断，不把源名砍掉：`场景名最长 120`，源名可能已经贴着上限
  const suffix = " 副本";
  const base = source.name.slice(0, Math.max(1, SCENE_NAME_MAX - suffix.length)).trimEnd();
  return { ok: true, newSceneId: input.newSceneId, name: `${base}${suffix}`, index: index + 1 };
}

export type RemovePlan =
  | { readonly ok: true; readonly nextSceneId: string }
  | { readonly ok: false; readonly reason: string };

/**
 * 删除：删的是当前场景时，**下一个选中**取"原位置的邻居"（后面优先，末尾则取前面）。
 * 这个选择交给这里算，而不是让界面各自猜——"删完后画布突然跳回第一幕"是最容易让人迷路的失败样式。
 */
export function planSceneRemove(input: {
  readonly scenes: readonly SceneListItem[];
  readonly sceneId: string;
}): RemovePlan {
  if (input.scenes.length <= 1) {
    return { ok: false, reason: "文档至少要保留一条场景，删掉最后一条会让文档非法" };
  }
  const index = input.scenes.findIndex((scene) => scene.id === input.sceneId);
  if (index < 0) return { ok: false, reason: "找不到要删除的场景" };
  const next = input.scenes[index + 1] ?? input.scenes[index - 1];
  if (next === undefined) return { ok: false, reason: "找不到要删除的场景" };
  return { ok: true, nextSceneId: next.id };
}
