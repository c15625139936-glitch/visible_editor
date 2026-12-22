/**
 * E-08 成组的纯计划层用例：扩张选择、成组、改组、解散、删除后修剪。
 *
 * 这些函数是纯的（进 scene、出命令），所以断言直接看命令序列与名册内容，
 * 不需要挂 React。UI 接线另见 `group-ui.test.tsx`。
 */
import { describe, expect, it } from "vitest";
import type { Scene } from "@repo/schema";
import {
  clampTiming,
  expandGroupSelection,
  groupOfElement,
  nextGroupId,
  planGroupCreate,
  planGroupDissolve,
  planGroupPrune,
  planGroupRetime,
  unionTiming,
} from "./grouping.ts";

function shape(id: string, start: number, duration: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    type: "shape",
    shape: "rect",
    fill: "#111111",
    fillMode: "solid",
    zIndex: 0,
    locked: false,
    transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.2, rotation: 0 },
    timing: { start, duration },
    ...extra,
  };
}

function scene(overrides: Partial<Scene> = {}): Scene {
  return {
    id: "s1",
    name: "S1",
    duration: 5000,
    background: "#FFFFFF",
    elements: [
      shape("a", 0, 1000),
      shape("b", 2000, 800),
      shape("c", 500, 500),
    ] as unknown as Scene["elements"],
    audio: [],
    animations: [],
    ...overrides,
  } as unknown as Scene;
}

describe("选择扩张（E-08）", () => {
  it("未成组的元素：原样返回", () => {
    expect(expandGroupSelection(scene(), ["a"])).toEqual(["a"]);
  });

  it("点到一个组成员：整组进来，顺序稳定且去重", () => {
    const withGroup = scene({
      groups: [
        {
          id: "g1",
          timing: { start: 0, duration: 2800 },
          members: [
            { elementId: "a", timing: { start: 0, duration: 1000 } },
            { elementId: "b", timing: { start: 2000, duration: 800 } },
          ],
        },
      ],
    } as Partial<Scene>);
    expect(expandGroupSelection(withGroup, ["b"])).toEqual(["b", "a"]);
    expect(expandGroupSelection(withGroup, ["b", "a"])).toEqual(["b", "a"]);
    expect(expandGroupSelection(withGroup, ["c", "a"])).toEqual(["c", "a", "b"]);
  });

  it("groupOfElement 找到归属，未成组返回 undefined", () => {
    const withGroup = scene({
      groups: [
        {
          id: "g1",
          timing: { start: 0, duration: 2800 },
          members: [
            { elementId: "a", timing: { start: 0, duration: 1000 } },
            { elementId: "b", timing: { start: 2000, duration: 800 } },
          ],
        },
      ],
    } as Partial<Scene>);
    expect(groupOfElement(withGroup, "a")?.id).toBe("g1");
    expect(groupOfElement(withGroup, "c")).toBeUndefined();
  });
});

describe("并集窗口与夹取", () => {
  it("unionTiming 取最早起点到最晚结束", () => {
    const elements = [
      { timing: { start: 500, duration: 500 } },
      { timing: { start: 2000, duration: 800 } },
    ] as unknown as Scene["elements"];
    expect(unionTiming(elements, 5000)).toEqual({ start: 500, duration: 2300 });
  });

  it("unionTiming 超场景时裁到场景内", () => {
    const elements = [{ timing: { start: 4800, duration: 900 } }] as unknown as Scene["elements"];
    expect(unionTiming(elements, 5000)).toEqual({ start: 4800, duration: 200 });
  });

  it("clampTiming 至少 1ms，且不越界", () => {
    expect(clampTiming({ start: -5, duration: 0 }, 5000)).toEqual({ start: 0, duration: 1 });
    expect(clampTiming({ start: 4999, duration: 100 }, 5000)).toEqual({ start: 4999, duration: 1 });
    expect(clampTiming({ start: 9000, duration: 100 }, 5000)).toEqual({ start: 4999, duration: 1 });
  });

  it("nextGroupId 跳开已占用的编号", () => {
    expect(nextGroupId(scene())).toBe("group-1");
    const used = scene({
      groups: [
        {
          id: "group-1",
          timing: { start: 0, duration: 100 },
          members: [
            { elementId: "a", timing: { start: 0, duration: 100 } },
            { elementId: "b", timing: { start: 0, duration: 100 } },
          ],
        },
      ],
    } as Partial<Scene>);
    expect(nextGroupId(used)).toBe("group-2");
  });
});

describe("成组（planGroupCreate）", () => {
  it("两个元素成组：先写名册，再把共用窗口写进每个成员", () => {
    const plan = planGroupCreate({ scene: scene(), elementIds: ["c", "b"], groupId: "g1" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const [set, ...patches] = plan.commands;
    expect(set?.kind).toBe("group.set");
    if (set?.kind !== "group.set") return;
    expect(set.groups[0]?.timing).toEqual({ start: 500, duration: 2300 });
    // 成员顺序 = 选中顺序（c 先、b 后），快照存成组前的各自时序
    expect(set.groups[0]?.members).toEqual([
      { elementId: "c", timing: { start: 500, duration: 500 } },
      { elementId: "b", timing: { start: 2000, duration: 800 } },
    ]);
    // c 的起点本来就在并集起点上，所以只补时长；与现值相同的 patch 不发（省撤销步）
    expect(patches.map((command) => command.kind)).toEqual([
      "element.patch", "element.patch", "element.patch",
    ]);
    expect(patches[0]).toMatchObject({ elementId: "c", path: "timing.duration", value: 2300 });
    expect(patches[1]).toMatchObject({ elementId: "b", path: "timing.start", value: 500 });
    expect(patches[2]).toMatchObject({ elementId: "b", path: "timing.duration", value: 2300 });
  });

  it("少于两个元素：拒绝（不是静默成组）", () => {
    const plan = planGroupCreate({ scene: scene(), elementIds: ["a", "a"], groupId: "g1" });
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.reason).toContain("至少");
  });

  it("选中里有已在别组的元素：整批拒绝并点名", () => {
    const withGroup = scene({
      groups: [
        {
          id: "g0",
          timing: { start: 0, duration: 1000 },
          members: [
            { elementId: "a", timing: { start: 0, duration: 500 } },
            { elementId: "c", timing: { start: 500, duration: 500 } },
          ],
        },
      ],
    } as Partial<Scene>);
    const plan = planGroupCreate({ scene: withGroup, elementIds: ["a", "b"], groupId: "g1" });
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.reason).toContain("a");
  });

  it("成员已不在场景：拒绝", () => {
    const plan = planGroupCreate({ scene: scene(), elementIds: ["a", "ghost"], groupId: "g1" });
    expect(plan.ok).toBe(false);
  });
});

describe("解散（planGroupDissolve）", () => {
  it("成员回到成组前的时序，名册里去掉这个组", () => {
    const created = planGroupCreate({ scene: scene(), elementIds: ["a", "b"], groupId: "g1" });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    // 模拟成组已落地：成员时序被改成共用窗口
    const afterCreate = scene({
      elements: [
        shape("a", 0, 2800),
        shape("b", 0, 2800),
        shape("c", 500, 500),
      ] as unknown as Scene["elements"],
      groups: [
        {
          id: "g1",
          timing: { start: 0, duration: 2800 },
          members: [
            { elementId: "a", timing: { start: 0, duration: 1000 } },
            { elementId: "b", timing: { start: 2000, duration: 800 } },
          ],
        },
      ],
    } as Partial<Scene>);

    const plan = planGroupDissolve({ scene: afterCreate, groupId: "g1" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const kinds = plan.commands.map((command) => command.kind);
    // a 的起点本来就是 0，回到 0 不需要发命令
    expect(kinds.filter((kind) => kind === "element.patch")).toHaveLength(3);
    expect(kinds.at(-1)).toBe("group.set");
    const last = plan.commands.at(-1);
    expect(last?.kind === "group.set" && last.groups).toEqual([]);
    // a 回到 0/1000（起点本来就是 0，只补时长）
    expect(plan.commands[0]).toMatchObject({ elementId: "a", path: "timing.duration", value: 1000 });
    // b 回到 2000/800
    expect(plan.commands[1]).toMatchObject({ elementId: "b", path: "timing.start", value: 2000 });
    expect(plan.commands[2]).toMatchObject({ elementId: "b", path: "timing.duration", value: 800 });
  });

  it("旧时序已越界（场景被裁短过）：解散时夹回场景内，不让命令失败", () => {
    const trimmed = scene({
      duration: 1200,
      elements: [
        shape("a", 0, 1200),
        shape("b", 0, 1200),
      ] as unknown as Scene["elements"],
      groups: [
        {
          id: "g1",
          timing: { start: 0, duration: 1200 },
          members: [
            { elementId: "a", timing: { start: 0, duration: 1000 } },
            { elementId: "b", timing: { start: 2000, duration: 800 } },
          ],
        },
      ],
    } as Partial<Scene>);
    const plan = planGroupDissolve({ scene: trimmed, groupId: "g1" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.commands[1]).toMatchObject({ elementId: "b", path: "timing.start", value: 1199 });
    expect(plan.commands[2]).toMatchObject({ elementId: "b", path: "timing.duration", value: 1 });
  });

  it("组不存在：拒绝", () => {
    const plan = planGroupDissolve({ scene: scene(), groupId: "nope" });
    expect(plan.ok).toBe(false);
  });
});

describe("改组窗口（planGroupRetime）", () => {
  it("名册与每个成员同时改，一条 group.set + 每个成员两条 patch", () => {
    const withGroup = scene({
      elements: [
        shape("a", 0, 2000),
        shape("b", 0, 2000),
      ] as unknown as Scene["elements"],
      groups: [
        {
          id: "g1",
          timing: { start: 0, duration: 2000 },
          members: [
            { elementId: "a", timing: { start: 0, duration: 1000 } },
            { elementId: "b", timing: { start: 2000, duration: 800 } },
          ],
        },
      ],
    } as Partial<Scene>);

    const plan = planGroupRetime({ scene: withGroup, groupId: "g1", timing: { start: 1000, duration: 500 } });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const set = plan.commands[0];
    expect(set?.kind === "group.set" && set.groups[0]?.timing).toEqual({ start: 1000, duration: 500 });
    // 起点变、时长变 → 每个成员两条
    expect(plan.commands.filter((command) => command.kind === "element.patch")).toHaveLength(4);
  });

  it("新窗口超出场景会被夹住，而不是报错", () => {
    const withGroup = scene({
      elements: [
        shape("a", 0, 1000),
        shape("b", 0, 1000),
      ] as unknown as Scene["elements"],
      groups: [
        {
          id: "g1",
          timing: { start: 0, duration: 1000 },
          members: [
            { elementId: "a", timing: { start: 0, duration: 1000 } },
            { elementId: "b", timing: { start: 0, duration: 1000 } },
          ],
        },
      ],
    } as Partial<Scene>);
    const plan = planGroupRetime({ scene: withGroup, groupId: "g1", timing: { start: 4500, duration: 2000 } });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const set = plan.commands[0];
    expect(set?.kind === "group.set" && set.groups[0]?.timing).toEqual({ start: 4500, duration: 500 });
  });
});

describe("删除后的名册修剪（planGroupPrune）", () => {
  const withGroup = (memberIds: readonly string[]) =>
    scene({
      groups: [
        {
          id: "g1",
          timing: { start: 0, duration: 2800 },
          members: memberIds.map((id) => ({ elementId: id, timing: { start: 0, duration: 100 } })),
        },
      ],
    } as Partial<Scene>);

  it("没有组：不产生命令", () => {
    expect(planGroupPrune({ scene: scene(), removedElementIds: ["a"] })).toBeNull();
  });

  it("组没被碰到：不产生命令", () => {
    expect(planGroupPrune({ scene: withGroup(["a", "b"]), removedElementIds: ["c"] })).toBeNull();
  });

  it("三人组删掉一人：名册剩两人，组还在", () => {
    const command = planGroupPrune({
      scene: withGroup(["a", "b", "c"]),
      removedElementIds: ["c"],
    });
    expect(command?.kind).toBe("group.set");
    if (command?.kind !== "group.set") return;
    expect(command.groups[0]?.members.map((member) => member.elementId)).toEqual(["a", "b"]);
  });

  it("两人组删掉一人：组直接解散（一个人没有可共用的对象）", () => {
    const command = planGroupPrune({ scene: withGroup(["a", "b"]), removedElementIds: ["b"] });
    expect(command?.kind).toBe("group.set");
    if (command?.kind !== "group.set") return;
    expect(command.groups).toEqual([]);
  });
});
