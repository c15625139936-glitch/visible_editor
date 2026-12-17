/**
 * CAN-01b：素材库抽屉的渲染层用例（哑组件，不连库）。
 *
 * 宿主那一半（`getPublicAssetUrl` → `planAudioInsertion` → `audio.add`）只在真浏览器/真库里
 * 才走得通，所以这里有意识地**不造假数据穿透到命令层**：那会得到"看起来插进去了"的假绿。
 * 计划层的三条拒绝另有纯函数用例（`asset-insert.test.ts`）盯着。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import type { AssetSummary } from "@repo/data";
import { AssetsPanel } from "./AssetsPanel.tsx";

const asset = (id: string, fileName: string, durationMs?: number): AssetSummary => ({
  id,
  projectId: "p1",
  fileName,
  mimeType: "audio/wav",
  byteSize: 2048,
  width: 0,
  height: 0,
  ...(durationMs === undefined ? {} : { durationMs }),
  createdAtMs: 1,
});

let container: HTMLDivElement;
let root: Root | null = null;

function mount(props: Parameters<typeof AssetsPanel>[0]): void {
  root = createRoot(container);
  act(() => {
    root?.render(<AssetsPanel {...props} />);
  });
}

const base = { loading: false, error: null, busy: false, onRemove: () => undefined, onUpload: () => undefined, onClose: () => undefined };

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container.remove();
});

describe("素材库抽屉", () => {
  it("空列表：给出空态文案，且没有任何插入按钮", () => {
    mount({ ...base, items: [], onInsert: () => undefined });
    expect(document.querySelector('[data-role="assets-empty"]')?.textContent).toContain("还没有音频素材");
    expect(document.querySelectorAll('[data-role="asset-insert"]')).toHaveLength(0);
  });

  it("有素材：每行一个文件名，未知时长显示 —（不是 0）", () => {
    mount({ ...base, items: [asset("a1", "bgm.wav"), asset("a2", "hit.wav", 4200)], onInsert: () => undefined });
    const rows = document.querySelectorAll('[data-role="asset-row"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("bgm.wav");
    expect(rows[0]?.textContent).toContain("—");
    expect(rows[1]?.textContent).toContain("4.2s");
  });

  it("点插入回传的是该行素材 id，不是行号", () => {
    const onInsert = vi.fn();
    mount({ ...base, items: [asset("a1", "bgm.wav", 1000), asset("a2", "hit.wav", 2000)], onInsert });
    const buttons = document.querySelectorAll<HTMLButtonElement>('[data-role="asset-insert"]');
    act(() => {
      buttons[1]?.click();
    });
    expect(onInsert).toHaveBeenCalledWith("a2");
  });

  it("忙碌时插入按钮禁用（避免连点插出两条）；错误文案原样显示", () => {
    mount({
      ...base,
      busy: true,
      error: "取素材地址失败：网络断了",
      items: [asset("a1", "bgm.wav", 1000)],
      onInsert: () => undefined,
    });
    expect(document.querySelector<HTMLButtonElement>('[data-role="asset-insert"]')?.disabled).toBe(true);
    expect(document.querySelector('[data-role="assets-error"]')?.textContent).toContain("网络断了");
  });

  it("删素材要两次点击：第一次只换文案，第二次才真回传", () => {
    const onRemove = vi.fn();
    mount({ ...base, items: [asset("a1", "bgm.wav", 1000)], onInsert: () => undefined, onRemove });
    const button = document.querySelector<HTMLButtonElement>('[data-role="asset-remove"]');
    expect(button?.textContent).toBe("删");
    act(() => {
      button?.click();
    });
    expect(onRemove).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLButtonElement>('[data-role="asset-remove"]')?.textContent).toBe("确认删");
    act(() => {
      document.querySelector<HTMLButtonElement>('[data-role="asset-remove"]')?.click();
    });
    expect(onRemove).toHaveBeenCalledWith("a1");
  });
});

describe("上传入口（AST-02）", () => {
  it("上传控件存在，accept 只放音频", () => {
    mount({ ...base, items: [], onInsert: () => undefined });
    const input = document.querySelector<HTMLInputElement>('[data-role="asset-upload-input"]');
    expect(input).not.toBeNull();
    expect(input?.getAttribute("accept")).toBe("audio/*");
  });

  it("选到文件就把 File 交出去（判断在上层，哑组件不拦）", () => {
    const picked = vi.fn();
    mount({ ...base, items: [], onInsert: () => undefined, onUpload: picked });
    const input = document.querySelector<HTMLInputElement>('[data-role="asset-upload-input"]');
    expect(input).not.toBeNull();
    const file = new File(["x"], "bgm.wav", { type: "audio/wav" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    act(() => {
      input?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(picked).toHaveBeenCalledTimes(1);
    expect(picked.mock.calls[0]?.[0]).toBe(file);
  });

  it("busy 期间上传控件禁用（防连传）", () => {
    mount({ ...base, busy: true, items: [], onInsert: () => undefined });
    const input = document.querySelector<HTMLInputElement>('[data-role="asset-upload-input"]');
    expect(input?.disabled).toBe(true);
  });
});
