/**
 * T44-a 命令失败提示的行为用例（jsdom）。
 *
 * 只测一条链路：applyDocCommands 的失败原因能透到 UI、下一次成功提交会清空、× 可手动关闭。
 * 浮标位置/遮挡属布局观感，jsdom 无几何信息，仍归手动。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { EditorProvider, useEditor } from "./app-provider.tsx";
import { CommandErrorNotice } from "./App.tsx";
import { INITIAL_DOC } from "./fixture.ts";

/** React 19 需显式声明 act 环境，否则每次 act 都往 stderr 打噪声 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | null = null;

let latest: ReturnType<typeof useEditor>;
function Probe(): null {
  latest = useEditor();
  return null;
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const mounted = root;
  act(() => {
    mounted.render(
      createElement(
        EditorProvider,
        {
          initialDoc: INITIAL_DOC,
          children: [
            createElement(Probe, { key: "probe" }),
            createElement(CommandErrorNotice, { key: "notice" }),
          ],
        },
      ),
    );
  });
});

afterEach(() => {
  const mounted = root;
  act(() => {
    mounted?.unmount();
  });
  root = null;
  container.remove();
});

function notice(): Element | null {
  return container.querySelector('[data-role="command-error"]');
}

function firstSceneId(): string {
  const scene = INITIAL_DOC.scenes[0];
  if (scene === undefined) throw new Error("fixture 无场景");
  return scene.id;
}

/** 首场景裁到 durationMs；1 违反 minSceneMs，5000 起是加长（fixture 场景 5000ms） */
function trimTo(durationMs: number): boolean {
  const label = "把场景裁到 " + String(durationMs) + "ms";
  let ok = false;
  act(() => {
    ok = latest.applyDocCommands([{ kind: "scene.trim", sceneId: firstSceneId(), durationMs }], label);
  });
  return ok;
}

describe("T44-a 命令失败提示", () => {
  it("失败时不改 doc，并弹出带 label 与原因的提示条", () => {
    expect(notice()).toBeNull();
    expect(trimTo(1)).toBe(false);
    const node = notice();
    expect(node).not.toBeNull();
    expect(node?.getAttribute("data-error-kind")).toBe("VALIDATION");
    const message = container.querySelector('[data-role="command-error-message"]');
    expect(message?.textContent ?? "").toContain("把场景裁到 1ms");
    expect(message?.textContent ?? "").toContain("未生效");
  });

  it("下一次成功提交会清掉上一次的失败提示", () => {
    expect(trimTo(1)).toBe(false);
    expect(notice()).not.toBeNull();
    expect(trimTo(6000)).toBe(true);
    expect(notice()).toBeNull();
    expect(latest.doc.scenes[0]?.duration).toBe(6000);
  });

  it("点 × 可手动关闭提示条", () => {
    expect(trimTo(1)).toBe(false);
    const dismiss = container.querySelector('[data-role="command-error-dismiss"]');
    expect(dismiss).not.toBeNull();
    act(() => {
      dismiss?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(notice()).toBeNull();
  });
});
