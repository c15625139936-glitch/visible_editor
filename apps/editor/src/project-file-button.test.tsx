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
  it("菜单项「导出工程」点一下就把工程文件交出去", () => {
    // 导出入口收进「导出 ▾」后，点击前必须先开菜单（这是交互路径变化，不是断言放宽）
    act(() => {
      button("editor-export-more").click();
    });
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
    // 显式把网络打断：不依赖"jsdom 没有真网络"这种环境偶然性。
    // fixture 的示例音频现在是内联 data: URL（自己就能取到），必须在这里主动造失败，
    // 否则这条用例验的是"取得到"，而不是它想验的"取不到也要出包"。
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
    // 工程包收在 ▾ 菜单里：先开菜单，再点选项
    act(() => {
      button("editor-export-more").click();
    });
    const buttonEl = button("editor-export-bundle");
    expect(buttonEl.textContent).toContain("含素材");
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
    vi.unstubAllGlobals();
  });
});

describe("导出工程的两种打包深度", () => {
  afterEach(() => {
    act(() => {
      document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
  });

  it("默认收起：顶栏只有一个「导出 ▾」，四项都在菜单里", () => {
    expect(document.querySelector('[data-role="editor-export-menu"]')).toBeNull();
    expect(document.querySelector('[data-role="editor-export-more"]')?.textContent).toBe("导出 ▾");
  });

  it("菜单四项：视频 / 静帧 / 工程 / 工程包，只有工程包写「含素材」", () => {
    act(() => {
      button("editor-export-more").click();
    });
    const items = [...document.querySelectorAll('[data-role="editor-export-menu"] [role="menuitem"]')].map(
      (item) => item.textContent ?? "",
    );
    expect(items).toHaveLength(4);
    expect(items[0]).toBe("导出视频");
    expect(items[1]).toBe("导出静帧");
    expect(items[2]).toBe("导出工程");
    expect(items[3]).toContain("含素材");
    // 只有工程包收素材：前三项产物都是"给人看的东西"，不含工程数据
    expect(items.filter((item) => item.includes("含素材"))).toHaveLength(1);
  });

  it("点工程项后菜单自己关掉", () => {
    act(() => {
      button("editor-export-more").click();
    });
    act(() => {
      button("editor-export-project").click();
    });
    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-role="editor-export-menu"]')).toBeNull();
  });

  it("点菜单外面会收起，不会挂在那里挡住画布", () => {
    act(() => {
      button("editor-export-more").click();
    });
    expect(document.querySelector('[data-role="editor-export-menu"]')).not.toBeNull();
    act(() => {
      document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(document.querySelector('[data-role="editor-export-menu"]')).toBeNull();
  });
});
