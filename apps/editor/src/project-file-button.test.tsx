/**
 * 「导出工程 / 导入工程」按钮接线（`P-07`，jsdom）。
 *
 * 只验界面这一层：点导出发了什么、选文件之后文档变成什么、失败时说了什么。
 * 真正值得盯的是**导入失败不能动文档**——半新半旧的文档比"没导进来"难收拾得多。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";

vi.mock("./project-file-io.ts", () => ({
  saveJsonFile: vi.fn(),
  saveBinaryFile: vi.fn(),
  readFileBytes: vi.fn(),
}));

import { readFileBytes, saveBinaryFile, saveJsonFile } from "./project-file-io.ts";
import { App } from "./App.tsx";
import { INITIAL_DOC } from "./fixture.ts";

const saveMock = vi.mocked(saveJsonFile);
const saveBinaryMock = vi.mocked(saveBinaryFile);
const readMock = vi.mocked(readFileBytes);

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  saveMock.mockReset();
  saveBinaryMock.mockReset();
  readMock.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(<App />);
  });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container.remove();
  root = null;
});

function button(role: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-role="${role}"]`);
  if (el === null) throw new Error(`顶栏没有 ${role}`);
  return el;
}

function title(): string {
  return button("editor-topbar-title").textContent ?? "";
}

function note(): string {
  return document.querySelector('[data-role="project-note"]')?.textContent ?? "";
}

/** 选文件的真实路径：给 input 挂上 files，再派发 change */
async function pickFile(text: string, name = "project.json"): Promise<void> {
  const input = button("import-project-input") as HTMLInputElement;
  const file = new File([text], name, { type: "application/json" });
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  readMock.mockResolvedValue(new TextEncoder().encode(text));
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
  });
}

describe("P-07 导出工程", () => {
  it("按钮常驻，文案是「导出工程」，点一下就把工程文件交出去", () => {
    expect(button("editor-export-project").textContent).toBe("导出工程");
    act(() => {
      button("editor-export-project").click();
    });
    expect(saveMock).toHaveBeenCalledTimes(1);
    const [text, name] = saveMock.mock.calls[0] as [string, string];
    const parsed = JSON.parse(text) as { kind: string; schemaVersion: number; doc: unknown };
    expect(parsed.kind).toBe("ve.project");
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.doc).toEqual(INITIAL_DOC);
    expect(name).toMatch(/^project-.+-\d{8}-\d{4}\.json$/);
    expect(note()).toContain("已导出");
  });
});

describe("P-07 导入工程", () => {
  it("导入一份合法工程：文档真的换掉了，并说明可以撤销", async () => {
    const imported = { ...INITIAL_DOC, title: "导入的作品" };
    await pickFile(
      JSON.stringify({ kind: "ve.project", schemaVersion: 1, exportedAt: "", doc: imported }),
      "我的备份.json",
    );
    expect(title()).toBe("导入的作品");
    expect(note()).toContain("已导入 我的备份.json");
    expect(note()).toContain("导入的作品");
    expect(note()).toContain("可撤销");
  });

  it("导入之后可以撤销回原来那份（导入是一次可撤回的提交）", async () => {
    const before = title();
    const imported = { ...INITIAL_DOC, title: "导入的作品" };
    await pickFile(
      JSON.stringify({ kind: "ve.project", schemaVersion: 1, exportedAt: "", doc: imported }),
    );
    expect(title()).toBe("导入的作品");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true }));
    });
    expect(title()).toBe(before);
  });

  it("不是 JSON：只报原因，文档一个字都不动", async () => {
    const before = title();
    await pickFile("not json at all");
    expect(note()).toContain("不是合法的 JSON");
    expect(title()).toBe(before);
  });

  it("版本比编辑器新：拒绝，并说清是 v2 对 v1", async () => {
    const before = title();
    const imported = { ...INITIAL_DOC, title: "未来的作品" };
    await pickFile(
      JSON.stringify({ kind: "ve.project", schemaVersion: 2, exportedAt: "", doc: imported }),
    );
    expect(note()).toContain("v2");
    expect(title()).toBe(before);
  });

  it("文档结构不合法：报出第一条 issue 的路径，不留半份", async () => {
    const before = title();
    await pickFile(
      JSON.stringify({
        kind: "ve.project",
        schemaVersion: 1,
        exportedAt: "",
        doc: { ...INITIAL_DOC, scenes: [] },
      }),
    );
    expect(note()).toContain("文档结构不合法");
    expect(note()).toContain("scenes");
    expect(title()).toBe(before);
  });

  it("读文件本身失败：说明读不出来，而不是「格式错误」", async () => {
    const input = button("import-project-input") as HTMLInputElement;
    const file = new File(["x"], "x.json", { type: "application/json" });
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    readMock.mockRejectedValue(new Error("权限不足"));
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });
    expect(note()).toContain("读取文件失败");
    expect(note()).toContain("权限不足");
  });
});

describe("P-07b 导出工程包", () => {
  it("素材取不到也照样出包，并如实报「几个取不到」", async () => {
    const buttonEl = button("editor-export-bundle");
    expect(buttonEl.textContent).toBe("导出工程包");
    await act(async () => {
      buttonEl.click();
      // 让 buildProjectBundle 的 fetch 走到失败分支（jsdom 里没有真网络）
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(saveBinaryMock).toHaveBeenCalledTimes(1);
    const [bytes, name, mime] = saveBinaryMock.mock.calls[0] as [Uint8Array, string, string];
    expect(name).toMatch(/^project-.+-\d{8}-\d{4}\.zip$/);
    expect(mime).toBe("application/zip");
    // zip 本地头魔数
    expect([...bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(note()).toContain("已导出");
    expect(note()).toContain("取不到");
  });
});
