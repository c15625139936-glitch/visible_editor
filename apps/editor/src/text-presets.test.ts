/**
 * 文字样式预置（E-03）：6 套，逐字段、只发真变了的那些。
 *
 * 判据都断言数字与路径，不写"看起来像"：
 * ① 六套齐全、id 唯一（右栏按 id 出按钮）；
 * ② 默认文字套「标题」= 4 条命令（颜色没变，所以不发）；
 * ③ 再套一次 = 0 条（不压空历史）；
 * ④ 「正文」字号/行高变、字重本来 400 不变 = 2 条。
 */
import { describe, expect, it } from "vitest";
import { createElement } from "@repo/element-spec";
import { TEXT_PRESETS, findTextPreset, planPresetCommands } from "./text-presets.ts";

const TEXT = createElement("text", {}, { id: "el-text" });

describe("E-03 文字预置", () => {
  it("六套齐全、id 唯一、每套都有 5 个排版字段里的至少 4 个", () => {
    expect(TEXT_PRESETS).toHaveLength(6);
    expect(new Set(TEXT_PRESETS.map((preset) => preset.id)).size).toBe(6);
    for (const preset of TEXT_PRESETS) {
      expect(Object.keys(preset.style).length).toBeGreaterThanOrEqual(4);
    }
  });

  it("套「标题」：改字号/字重/行高/字距 4 条，颜色本来就是 #111111 不发", () => {
    const preset = findTextPreset("title");
    if (preset === undefined) throw new Error("缺 title");
    const commands = planPresetCommands("scene-1", TEXT, preset);
    expect(commands).toEqual([
      { kind: "element.patch", sceneId: "scene-1", elementId: "el-text", path: "style.fontSize", value: 72 },
      { kind: "element.patch", sceneId: "scene-1", elementId: "el-text", path: "style.fontWeight", value: 700 },
      { kind: "element.patch", sceneId: "scene-1", elementId: "el-text", path: "style.lineHeight", value: 1.2 },
      { kind: "element.patch", sceneId: "scene-1", elementId: "el-text", path: "style.letterSpacing", value: -1 },
    ]);
  });

  it("已经是标题样：再点一次一条命令都不发", () => {
    const preset = findTextPreset("title");
    if (preset === undefined) throw new Error("缺 title");
    const titled = { ...TEXT, style: { ...TEXT.style, ...preset.style } };
    expect(planPresetCommands("scene-1", titled, preset)).toEqual([]);
  });

  it("套「正文」：字号 48→36、行高 1.4→1.7 两条；字重本来就是 400 不发", () => {
    const preset = findTextPreset("body");
    if (preset === undefined) throw new Error("缺 body");
    const commands = planPresetCommands("scene-1", TEXT, preset);
    expect(commands.map((command) => (command.kind === "element.patch" ? `${command.path}=${String(command.value)}` : command.kind))).toEqual([
      "style.fontSize=36",
      "style.lineHeight=1.7",
    ]);
  });

  it("预置不碰对齐与位置：命令里没有 align / transform", () => {
    for (const preset of TEXT_PRESETS) {
      for (const command of planPresetCommands("scene-1", TEXT, preset)) {
        if (command.kind !== "element.patch") throw new Error("只该发 element.patch");
        expect(command.path.startsWith("style.")).toBe(true);
        expect(command.path).not.toBe("style.align");
      }
    }
  });
});
