/**
 * `SCN-01` 场景管理三条的判断层用例（纯函数）。
 *
 * 重点在"拒绝要说得清"与"删完选中谁"：前者决定用户能不能自己改对，
 * 后者决定他还认不认得自己在看哪一幕。
 */
import { describe, expect, it } from "vitest";
import { LIMITS } from "@repo/schema";
import { SCENE_NAME_MAX, planSceneDuplicate, planSceneMove, planSceneRemove, planSceneRename } from "./scene-manage.ts";

const s = (id: string, name = id) => ({ id, name });

describe("改名", () => {
  it("去首尾空白后提交；与现名相同是 noop，不产命令", () => {
    expect(planSceneRename({ currentName: "开场", nextName: "  第一幕  " })).toEqual({ ok: true, name: "第一幕" });
    expect(planSceneRename({ currentName: "开场", nextName: " 开场 " })).toEqual({ ok: "noop" });
  });

  it("空名 / 全空白拒绝（schema 是 min(1)，写进去就是脏数据）", () => {
    expect(planSceneRename({ currentName: "开场", nextName: "" })).toEqual({ ok: false, reason: "场景名不能为空" });
    expect(planSceneRename({ currentName: "开场", nextName: "   " }).ok).toBe(false);
  });

  it("超长拒绝，理由里带两个数字，用户知道要砍多少", () => {
    const long = "名".repeat(SCENE_NAME_MAX + 3);
    const plan = planSceneRename({ currentName: "开场", nextName: long });
    expect(plan.ok).toBe(false);
    if (plan.ok === false && "reason" in plan) {
      expect(plan.reason).toContain(String(SCENE_NAME_MAX));
      expect(plan.reason).toContain(String(SCENE_NAME_MAX + 3));
    }
  });
});

describe("复制", () => {
  it("插在原场景之后，名字加「副本」", () => {
    const plan = planSceneDuplicate({ scenes: [s("a"), s("b"), s("c")], sceneId: "b", newSceneId: "b2" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan).toMatchObject({ newSceneId: "b2", name: "b 副本", index: 2 });
  });

  it("源名贴着长度上限时，只截源名、保住「副本」后缀", () => {
    const long = "名".repeat(SCENE_NAME_MAX);
    const plan = planSceneDuplicate({ scenes: [s("a", long)], sceneId: "a", newSceneId: "a2" });
    if (!plan.ok) return;
    expect(plan.name.length).toBeLessThanOrEqual(SCENE_NAME_MAX);
    expect(plan.name.endsWith(" 副本")).toBe(true);
  });

  it("场景数到上限拒绝；找不到源拒绝", () => {
    const scenes = Array.from({ length: LIMITS.scenes }, (_, i) => s(`s${String(i)}`));
    const over = planSceneDuplicate({ scenes, sceneId: "s0", newSceneId: "new" });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.reason).toContain(String(LIMITS.scenes));
    expect(planSceneDuplicate({ scenes: [s("a")], sceneId: "zz", newSceneId: "x" }).ok).toBe(false);
  });
});

describe("删除", () => {
  it("删中间：选中后一条；删末尾：回退到前一条——不跳回第一幕", () => {
    const scenes = [s("a"), s("b"), s("c")];
    expect(planSceneRemove({ scenes, sceneId: "b" })).toEqual({ ok: true, nextSceneId: "c" });
    expect(planSceneRemove({ scenes, sceneId: "c" })).toEqual({ ok: true, nextSceneId: "b" });
    expect(planSceneRemove({ scenes, sceneId: "a" })).toEqual({ ok: true, nextSceneId: "b" });
  });

  it("只剩一条时拒绝（scenes.min(1) 会让文档非法）", () => {
    const plan = planSceneRemove({ scenes: [s("only")], sceneId: "only" });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain("至少要保留");
  });
});

describe("场景上下移（SCN-02）", () => {
  const scenes = [
    { id: "s1", name: "封面" },
    { id: "s2", name: "内容" },
    { id: "s3", name: "片尾" },
  ];

  it("中间的场景上移 / 下移都给出目标下标", () => {
    expect(planSceneMove({ scenes, sceneId: "s2", direction: "up" })).toEqual({ ok: true, toIndex: 0 });
    expect(planSceneMove({ scenes, sceneId: "s2", direction: "down" })).toEqual({ ok: true, toIndex: 2 });
  });

  it("边界拒绝：第一条不能再上移、最后一条不能再下移（不产空步）", () => {
    const up = planSceneMove({ scenes, sceneId: "s1", direction: "up" });
    const down = planSceneMove({ scenes, sceneId: "s3", direction: "down" });
    expect(up.ok).toBe(false);
    expect(down.ok).toBe(false);
    if (!up.ok) expect(up.reason).toContain("第一条");
    if (!down.ok) expect(down.reason).toContain("最后一条");
  });

  it("只有一条场景时两个方向都拒绝", () => {
    const one = [{ id: "s1", name: "封面" }];
    expect(planSceneMove({ scenes: one, sceneId: "s1", direction: "up" }).ok).toBe(false);
    expect(planSceneMove({ scenes: one, sceneId: "s1", direction: "down" }).ok).toBe(false);
  });

  it("找不到场景拒绝", () => {
    expect(planSceneMove({ scenes, sceneId: "zz", direction: "up" }).ok).toBe(false);
  });
});
