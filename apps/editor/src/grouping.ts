/**
 * 成组（`E-08`）的纯计划层：给定"当前场景 + 选中的元素"，算出要发的命令。
 *
 * **组是什么，不是什么**：
 * - 组**不是元素类型**（CHG-012 已裁决），也不是"给元素加个 groupId"。它是场景上的
 *   一张名册（`Scene.groups`）：成员是谁 + 共用哪一段进出场窗口。
 * - 组**不影响渲染**。成组的时候就把组窗口写进每个成员的 `element.timing`，
 *   渲染器 / 引擎 / 导出管线全都只看元素自己的时序，不需要认识"组"。
 * - 解散时把成组那一刻的快照写回元素，这就是 PRD 的"解散后恢复各自时序"。
 *
 * 这样做的代价是"组"在数据层只是名册，所以**组窗口不是一个独立的时间对象**：
 * 谁改了成员的时序，组窗口就与实际不一致了。因此这一刀的入口只有两处——
 * 面板上的组窗口输入框、以及"点成员即选整组"（让改动天然成批）——不开放
 * "在时间轴上单独拖组里的某一个"。
 */
import type { DocCommand } from "@repo/editor-core";
import type { Element, Scene, SceneGroup, Timing } from "@repo/schema";

/** 下一个可用组 id：`group-1`、`group-2`…（纯函数，不碰全局发号器） */
export function nextGroupId(scene: Scene): string {
  const used = new Set((scene.groups ?? []).map((group) => group.id));
  let index = 1;
  while (used.has(`group-${String(index)}`)) index += 1;
  return `group-${String(index)}`;
}

/** 找到元素所属的组（没有就返回 undefined） */
export function groupOfElement(scene: Scene, elementId: string): SceneGroup | undefined {
  return (scene.groups ?? []).find((group) =>
    group.members.some((member) => member.elementId === elementId),
  );
}

/**
 * 把选中集合按"组成员全进全出"扩张（去重，保持原顺序，组员追加在后面）。
 *
 * 为什么点一个成员要选中整组：组的意义是"这些块共用一套进出场"，只选中一个的话
 * 用户下一次拖动/对齐就只动一块，组立刻名存实亡。**选中整组**是最省事的让"组"可见
 * 的办法，而且不用引入"组包围盒"这种新几何概念。
 */
export function expandGroupSelection(scene: Scene, ids: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    out.push(id);
  };
  for (const id of ids) {
    push(id);
    const group = groupOfElement(scene, id);
    if (group === undefined) continue;
    for (const member of group.members) {
      if (scene.elements.some((element) => element.id === member.elementId)) push(member.elementId);
    }
  }
  return out;
}

/** 组的共用窗口 = 成员的并集区间，再按住场景时长裁一刀 */
export function unionTiming(elements: readonly Element[], sceneDurationMs: number): Timing {
  let start = Number.POSITIVE_INFINITY;
  let end = 0;
  for (const element of elements) {
    start = Math.min(start, element.timing.start);
    end = Math.max(end, element.timing.start + element.timing.duration);
  }
  if (!Number.isFinite(start)) return { start: 0, duration: 1 };
  const clampedStart = Math.max(0, Math.min(start, sceneDurationMs - 1));
  const clampedEnd = Math.min(end, sceneDurationMs);
  return { start: clampedStart, duration: Math.max(1, clampedEnd - clampedStart) };
}

/** 把一段时序夹进场景：起点夹到 [0, 时长-1]，长度夹到至少 1ms 且不越界 */
export function clampTiming(timing: Timing, sceneDurationMs: number): Timing {
  const start = Math.max(0, Math.min(Math.round(timing.start), sceneDurationMs - 1));
  const duration = Math.max(1, Math.min(Math.round(timing.duration), sceneDurationMs - start));
  return { start, duration };
}

function timingPatch(sceneId: string, element: Element, timing: Timing): DocCommand[] {
  const out: DocCommand[] = [];
  if (element.timing.start !== timing.start) {
    out.push({
      kind: "element.patch",
      sceneId,
      elementId: element.id,
      path: "timing.start",
      value: timing.start,
    });
  }
  if (element.timing.duration !== timing.duration) {
    out.push({
      kind: "element.patch",
      sceneId,
      elementId: element.id,
      path: "timing.duration",
      value: timing.duration,
    });
  }
  return out;
}

export type GroupPlan =
  | { readonly ok: true; readonly commands: readonly DocCommand[]; readonly groupId: string }
  | { readonly ok: false; readonly reason: string };

/**
 * 成组。拒绝的四种情况都要点名原因，且**整批拒绝**而不是"跳过不合法的"：
 * 用户看到"组成了但少了一个块"，比看到一句"XX 已在另一组"难查得多。
 */
export function planGroupCreate(input: {
  readonly scene: Scene;
  readonly elementIds: readonly string[];
  readonly groupId: string;
  readonly name?: string;
}): GroupPlan {
  const { scene } = input;
  const ids = [...new Set(input.elementIds)];
  if (ids.length < 2) return { ok: false, reason: "成组至少要选中 2 个元素" };

  const members: Element[] = [];
  for (const id of ids) {
    const element = scene.elements.find((item) => item.id === id);
    if (element === undefined) return { ok: false, reason: `选中的元素已不在本场景：${id}` };
    members.push(element);
  }

  const alreadyGrouped = ids.filter((id) => groupOfElement(scene, id) !== undefined);
  if (alreadyGrouped.length > 0) {
    return {
      ok: false,
      reason: `有 ${String(alreadyGrouped.length)} 个元素已在别的组里，先解散那个组：${alreadyGrouped.join("、")}`,
    };
  }

  const timing = unionTiming(members, scene.duration);
  const group: SceneGroup = {
    id: input.groupId,
    ...(input.name === undefined ? {} : { name: input.name }),
    timing,
    members: members.map((element) => ({ elementId: element.id, timing: { ...element.timing } })),
  };

  const commands: DocCommand[] = [
    { kind: "group.set", sceneId: scene.id, groups: [...(scene.groups ?? []), group] },
  ];
  for (const element of members) commands.push(...timingPatch(scene.id, element, timing));

  return { ok: true, commands, groupId: group.id };
}

/** 解散：先把各自旧时序写回元素，再把组从名册里摘掉（顺序无所谓，同一批一次历史） */
export function planGroupDissolve(input: {
  readonly scene: Scene;
  readonly groupId: string;
}): GroupPlan {
  const { scene } = input;
  const group = (scene.groups ?? []).find((item) => item.id === input.groupId);
  if (group === undefined) return { ok: false, reason: `找不到这个组：${input.groupId}` };

  const commands: DocCommand[] = [];
  for (const member of group.members) {
    const element = scene.elements.find((item) => item.id === member.elementId);
    // 成员已被删掉就只跳过它：组名册仍然要摘掉
    if (element === undefined) continue;
    // 快照是"成组那一刻"的时序；如果之后场景被裁短过，旧值可能已经越界，
    // 这一次落地必须夹回场景内，否则 element.patch 会被 schema 判非法。
    commands.push(...timingPatch(scene.id, element, clampTiming(member.timing, scene.duration)));
  }

  const rest = (scene.groups ?? []).filter((item) => item.id !== group.id);
  commands.push({ kind: "group.set", sceneId: scene.id, groups: rest });
  return { ok: true, commands, groupId: group.id };
}

/**
 * 改组窗口：名册里的 `timing` 与每个成员的 `timing` 一起写。
 *
 * 为什么组窗口不单独存一份渲染用的时序：那份数据没有任何消费者——播放时读的是
 * 元素时序，组窗口只用来在面板上显示和下一次同步。两处存同一个事实，迟早不一致。
 */
export function planGroupRetime(input: {
  readonly scene: Scene;
  readonly groupId: string;
  readonly timing: Timing;
}): GroupPlan {
  const { scene } = input;
  const group = (scene.groups ?? []).find((item) => item.id === input.groupId);
  if (group === undefined) return { ok: false, reason: `找不到这个组：${input.groupId}` };

  const timing = clampTiming(input.timing, scene.duration);
  const nextGroup: SceneGroup = { ...group, timing };
  const groups = (scene.groups ?? []).map((item) => (item.id === group.id ? nextGroup : item));

  const commands: DocCommand[] = [
    { kind: "group.set", sceneId: scene.id, groups },
  ];
  for (const member of group.members) {
    const element = scene.elements.find((item) => item.id === member.elementId);
    if (element === undefined) continue;
    commands.push(...timingPatch(scene.id, element, timing));
  }
  return { ok: true, commands, groupId: group.id };
}

/**
 * 删除元素后的名册修剪：成员被删到只剩 1 个就解散这个组。
 *
 * 为什么剩一个就解散而不是留个"1 人组"：schema 要求 `members.min(2)`，而且
 * "组"的语义就是"共用一套时序"，一个人没有可共用的对象。剩下的那个成员保留
 * 当前时序（它已经按组窗口跑过一段，不会被写回成组前的旧值——那个旧值属于
 * 一个已经不成立的组合）。
 */
export function planGroupPrune(input: {
  readonly scene: Scene;
  readonly removedElementIds: readonly string[];
}): DocCommand | null {
  const groups = input.scene.groups ?? [];
  if (groups.length === 0) return null;
  const removed = new Set(input.removedElementIds);
  const next = groups
    .map((group) => ({ ...group, members: group.members.filter((member) => !removed.has(member.elementId)) }))
    .filter((group) => group.members.length >= 2);
  // 只比长度会漏掉"三人组删一人"（组数没变、成员少了），必须逐组比成员
  const untouched =
    next.length === groups.length &&
    next.every((group, index) => {
      const before = groups[index];
      if (before === undefined || before.id !== group.id) return false;
      return (
        before.members.length === group.members.length &&
        before.members.every((member, position) => member.elementId === group.members[position]?.elementId)
      );
    });
  if (untouched) return null;
  return { kind: "group.set", sceneId: input.scene.id, groups: next };
}
