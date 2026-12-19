/**
 * CAN-01b / T38-a：素材库抽屉的渲染层用例（哑组件，不连库）。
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
import { ASSET_DRAG_TYPE, decodeAssetDragPayload } from "./asset-drop.ts";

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

const base = {
  loading: false,
  error: null,
  busy: false,
  thumbs: {} as Readonly<Record<string, string>>,
  onRemove: () => undefined,
  onUpload: () => undefined,
  onClose: () => undefined,
};

/** 图片素材：尺寸/时长与音频不同，单测要能单独造 */
const imageAsset = (id: string, fileName: string): AssetSummary => ({
  id,
  projectId: "p1",
  fileName,
  mimeType: "image/png",
  byteSize: 4096,
  width: 1920,
  height: 1080,
  createdAtMs: 1,
});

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
    expect(document.querySelector('[data-role="assets-empty"]')?.textContent).toContain("还没有素材");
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
  it("上传控件存在，accept 放开到音频/图片/视频", () => {
    mount({ ...base, items: [], onInsert: () => undefined });
    const input = document.querySelector<HTMLInputElement>('[data-role="asset-upload-input"]');
    expect(input).not.toBeNull();
    expect(input?.getAttribute("accept")).toBe("audio/*,image/*,video/*");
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

describe("缩略图与多类型（T38-a）", () => {
  it("有 thumbs 就渲染 img，没有就渲染类型图标（不留破图）", () => {
    mount({
      ...base,
      items: [asset("a1", "bgm.wav", 1000), imageAsset("i1", "cover.png")],
      thumbs: { i1: "http://x/thumb.webp" },
      onInsert: () => undefined,
    });
    const rows = document.querySelectorAll('[data-role="asset-row"]');
    expect(rows).toHaveLength(2);
    // 音频没有画面：不取缩略图，直接图标
    expect(rows[0]?.querySelector('[data-role="asset-thumb"]')).toBeNull();
    expect(rows[0]?.querySelector('[data-role="asset-thumb-fallback"]')?.textContent).toBe("音频");
    // 图片有地址：<img>，且懒加载
    const img = rows[1]?.querySelector<HTMLImageElement>('[data-role="asset-thumb"]');
    expect(img?.getAttribute("src")).toBe("http://x/thumb.webp");
    expect(img?.getAttribute("loading")).toBe("lazy");
  });

  it("缩略图加载失败后换成图标（老素材没有 thumb.webp 也不会破图）", () => {
    mount({
      ...base,
      items: [imageAsset("i1", "cover.png")],
      thumbs: { i1: "http://x/missing.webp" },
      onInsert: () => undefined,
    });
    const img = document.querySelector<HTMLImageElement>('[data-role="asset-thumb"]');
    expect(img).not.toBeNull();
    act(() => {
      img?.dispatchEvent(new Event("error"));
    });
    expect(document.querySelector('[data-role="asset-thumb"]')).toBeNull();
    expect(document.querySelector('[data-role="asset-thumb-fallback"]')?.textContent).toBe("图片");
  });

  it("图片素材也列出：文件名、类型、尺寸都显示", () => {
    mount({ ...base, items: [imageAsset("i1", "cover.png")], onInsert: () => undefined });
    const row = document.querySelector('[data-role="asset-row"]');
    expect(row?.textContent).toContain("cover.png");
    expect(row?.textContent).toContain("图片");
    expect(row?.textContent).toContain("1920×1080");
  });

  it("音频没有像素尺寸时显示「—」而不是 0×0", () => {
    mount({ ...base, items: [asset("a1", "bgm.wav", 1000)], onInsert: () => undefined });
    expect(document.querySelector('[data-role="asset-row"]')?.textContent).toContain("—");
    expect(document.querySelector('[data-role="asset-row"]')?.textContent).not.toContain("0×0");
  });
});

describe("浮层定位（踩过的坑）", () => {
  it("遮罩是 fixed 覆盖全屏：absolute + top:100% 会被顶到视口下方，看起来像「点了没反应」", () => {
    mount({ ...base, items: [], onInsert: () => undefined });
    const overlay = document.querySelector<HTMLElement>('[data-role="assets-overlay"]');
    expect(overlay).not.toBeNull();
    expect(overlay?.style.position).toBe("fixed");
    // 面板在遮罩里面（不是兄弟节点），居中由遮罩的 place-items 负责
    expect(overlay?.querySelector('[data-role="assets-panel"]')).not.toBeNull();
  });

  it("点遮罩关闭；点面板内部不关闭", () => {
    const onClose = vi.fn();
    mount({ ...base, items: [], onInsert: () => undefined, onClose });
    const overlay = document.querySelector<HTMLElement>('[data-role="assets-overlay"]');
    const panel = document.querySelector<HTMLElement>('[data-role="assets-panel"]');
    act(() => {
      panel?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    act(() => {
      overlay?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

/** 假 dataTransfer：jsdom 没有 DataTransfer，React 只读 event.dataTransfer 这个属性 */
function fakeDataTransfer(): { readonly written: { type: string; value: string }[]; setData: (t: string, v: string) => void; effectAllowed: string } {
  const written: { type: string; value: string }[] = [];
  return {
    written,
    setData: (type: string, value: string) => {
      written.push({ type, value });
    },
    effectAllowed: "unset",
  };
}

function dispatchDrag(type: "dragstart" | "dragend", el: Element, dt?: Record<string, unknown>): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  if (dt !== undefined) Object.defineProperty(event, "dataTransfer", { value: dt });
  act(() => {
    el.dispatchEvent(event);
  });
  return event;
}

describe("CAN-01 素材卡片可拖进画布", () => {
  it("图片卡片可拖：dragstart 写出自定义 MIME 载荷，且能解码回原值", () => {
    mount({ ...base, items: [imageAsset("a-img", "big.png")], onInsert: () => undefined });
    const card = document.querySelector<HTMLElement>('[data-role="asset-row"]');
    expect(card?.getAttribute("draggable")).toBe("true");
    expect(card?.getAttribute("data-asset-kind")).toBe("image");

    const dt = fakeDataTransfer();
    dispatchDrag("dragstart", card!, dt as unknown as Record<string, unknown>);
    expect(dt.written).toHaveLength(1);
    expect(dt.written[0]?.type).toBe(ASSET_DRAG_TYPE);
    expect(decodeAssetDragPayload(dt.written[0]?.value ?? "")).toEqual({
      id: "a-img",
      fileName: "big.png",
      mimeType: "image/png",
      width: 1920,
      height: 1080,
    });
  });

  it("拖动中遮罩穿透（pointer-events: none），dragend 后收回", () => {
    mount({ ...base, items: [imageAsset("a-img", "big.png")], onInsert: () => undefined });
    const card = document.querySelector<HTMLElement>('[data-role="asset-row"]')!;
    const overlay = (): HTMLElement => document.querySelector<HTMLElement>('[data-role="assets-overlay"]')!;

    expect(overlay().style.pointerEvents).toBe("");
    dispatchDrag("dragstart", card, fakeDataTransfer() as unknown as Record<string, unknown>);
    // 遮罩全屏盖着画布：不放行指针事件的话，drop 永远落在遮罩上，画布收不到
    expect(overlay().style.pointerEvents).toBe("none");
    expect(overlay().getAttribute("data-dragging")).toBe("true");

    dispatchDrag("dragend", card);
    expect(overlay().style.pointerEvents).toBe("");
    expect(overlay().getAttribute("data-dragging")).toBe("false");
  });

  it("音频卡片不可拖，且 dragstart 被拦下（防止空中出现一个拖不动的影子）", () => {
    mount({ ...base, items: [asset("a-audio", "bgm.wav", 1000)], onInsert: () => undefined });
    const card = document.querySelector<HTMLElement>('[data-role="asset-row"]')!;
    expect(card.getAttribute("draggable")).toBe("false");
    const dt = fakeDataTransfer();
    const event = dispatchDrag("dragstart", card, dt as unknown as Record<string, unknown>);
    expect(dt.written).toHaveLength(0);
    expect(event.defaultPrevented).toBe(true);
  });

  it("视频卡片可拖（与「插入画布」同一套几何）", () => {
    const video: AssetSummary = { ...imageAsset("a-video", "clip.mp4"), mimeType: "video/mp4" };
    mount({ ...base, items: [video], onInsert: () => undefined });
    const card = document.querySelector<HTMLElement>('[data-role="asset-row"]')!;
    expect(card.getAttribute("draggable")).toBe("true");
    expect(card.getAttribute("data-asset-kind")).toBe("video");
  });

  it("忙碌时图片卡片也不许拖（上传中拖走的是半个素材）", () => {
    mount({ ...base, busy: true, items: [imageAsset("a-img", "big.png")], onInsert: () => undefined });
    expect(document.querySelector('[data-role="asset-row"]')?.getAttribute("draggable")).toBe("false");
  });
});
