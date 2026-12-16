/**
 * `layerCommands` 的映射单测（T15-a2）。
 *
 * 唯一值得单测的点：**步骤 → 命令的 toIndex 不能手算偏移**。`planLayer` 返回的每一步
 * `to` 都是「此刻」的下标，直接搬给 `element.reorder.toIndex` 即可；任何「再加一个 offset」
 * 的"贴心修正"都会让多选置顶错位，而 e2e 里未必看得出来（两个元素互换时看起来也"动了"）。
 */
import { describe, expect, it } from "vitest";

import { layerCommands } from "./layer-commands.ts";

const IDS = ["a", "b", "c"] as const;

describe("layerCommands", () => {
  it("单元素置顶：一条命令，toIndex = 末位", () => {
    const commands = layerCommands("scene-1", IDS, ["b"], "top");
    expect(commands).toHaveLength(1);
    expect(commands[0]).toEqual({ kind: "element.reorder", sceneId: "scene-1", elementId: "b", toIndex: 2 });
  });

  it("多选置底：两条命令，按步骤顺序给出", () => {
    const commands = layerCommands("scene-1", IDS, ["b", "c"], "bottom");
    expect(commands).toHaveLength(2);
    expect(commands[0]).toMatchObject({ elementId: "b", toIndex: 0 });
    expect(commands[1]).toMatchObject({ elementId: "c", toIndex: 1 });
  });

  it("已在顶：置顶不产命令（按钮该置灰）", () => {
    expect(layerCommands("scene-1", IDS, ["c"], "top")).toEqual([]);
  });

  it("全选：四个方向都不产命令", () => {
    for (const op of ["top", "up", "down", "bottom"] as const) {
      expect(layerCommands("scene-1", IDS, [...IDS], op)).toEqual([]);
    }
  });

  it("命令的 kind 一律是 element.reorder（不新增命令类型）", () => {
    const commands = layerCommands("scene-1", ["a", "b", "c", "d"], ["b", "d"], "up");
    expect(commands.length).toBeGreaterThan(0);
    for (const command of commands) expect(command.kind).toBe("element.reorder");
  });

  it("sceneId 原样透传（不同场景不会串）", () => {
    const commands = layerCommands("scene-9", IDS, ["a"], "down");
    expect(commands[0]).toMatchObject({ sceneId: "scene-9", elementId: "a", toIndex: 1 });
  });
});
