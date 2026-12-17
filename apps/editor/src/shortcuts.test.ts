/**
 * 快捷键判据（纯函数）。只钉"哪一次按键算哪个意图、哪一次必须放行"。
 * 真正改文档的部分在 provider 的接线里，由 `shortcuts-wire.test.tsx` 钉。
 */
import { describe, expect, it } from "vitest";
import { NUDGE_STEP_COARSE_PX, NUDGE_STEP_PX, isEditableTarget, shortcutIntent } from "./shortcuts.ts";

const base = { metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };

describe("shortcutIntent", () => {
  it("Delete / Backspace 都是删除；Cmd+Backspace 不抢（那是系统的行删除）", () => {
    expect(shortcutIntent({ ...base, key: "Delete" }, false)).toEqual({ kind: "delete" });
    expect(shortcutIntent({ ...base, key: "Backspace" }, false)).toEqual({ kind: "delete" });
    expect(shortcutIntent({ ...base, key: "Backspace", metaKey: true }, false)).toBeNull();
  });

  it("Cmd/Ctrl+D 是复制，大小写等价", () => {
    expect(shortcutIntent({ ...base, key: "d", metaKey: true }, false)).toEqual({ kind: "duplicate" });
    expect(shortcutIntent({ ...base, key: "D", ctrlKey: true }, false)).toEqual({ kind: "duplicate" });
  });

  it("方向键微移 1px，Shift 加到 10px", () => {
    expect(shortcutIntent({ ...base, key: "ArrowLeft" }, false)).toEqual({ kind: "nudge", dx: -NUDGE_STEP_PX, dy: 0 });
    expect(shortcutIntent({ ...base, key: "ArrowDown", shiftKey: true }, false)).toEqual({
      kind: "nudge",
      dx: 0,
      dy: NUDGE_STEP_COARSE_PX,
    });
  });

  it("带 Alt 的一律放行（macOS 的 Alt 是字符输入层）", () => {
    expect(shortcutIntent({ ...base, key: "Backspace", altKey: true }, false)).toBeNull();
    expect(shortcutIntent({ ...base, key: "ArrowRight", altKey: true }, false)).toBeNull();
  });

  it("焦点在输入控件里时一律放行——在文本框里按 Delete 是删字符", () => {
    expect(shortcutIntent({ ...base, key: "Delete" }, true)).toBeNull();
    expect(shortcutIntent({ ...base, key: "ArrowLeft" }, true)).toBeNull();
    expect(shortcutIntent({ ...base, key: "d", metaKey: true }, true)).toBeNull();
  });

  it("历史栈的两条（Cmd+Z / Cmd+Shift+Z）不归这里管，必须返回 null", () => {
    expect(shortcutIntent({ ...base, key: "z", metaKey: true }, false)).toBeNull();
    expect(shortcutIntent({ ...base, key: "Z", metaKey: true, shiftKey: true }, false)).toBeNull();
  });
});

describe("isEditableTarget", () => {
  it("input / textarea / select / contenteditable 都算可编辑", () => {
    const input = document.createElement("input");
    const area = document.createElement("textarea");
    const select = document.createElement("select");
    const div = document.createElement("div");
    div.setAttribute("contenteditable", "true");
    const plain = document.createElement("div");
    expect(isEditableTarget(input)).toBe(true);
    expect(isEditableTarget(area)).toBe(true);
    expect(isEditableTarget(select)).toBe(true);
    expect(isEditableTarget(div)).toBe(true);
    expect(isEditableTarget(plain)).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});
