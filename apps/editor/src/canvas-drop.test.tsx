/**
 * `CAN-01` 素材拖进画布（jsdom）。
 *
 * jsdom 没有 HTML5 拖拽实现（连 `DataTransfer` 都没有），所以这里自己造一个假的
 * dataTransfer 挂到原生事件上再 dispatch——React 只读 `event.dataTransfer` 这个属性，
 * 不关心它是不是真的。
 *
 * 能验：落点几何（命中层的 px 是纯算术结果，jsdom 里也是真数字）、比例是否等于素材
 * 宽高比（不拉伸）、拒绝路径是否报错且不落库。
 * 不能验：真浏览器的拖拽手势与拖影（Mac 上 e2e + 人工验收负责）。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import type { AssetSummary, DataResult } from "@repo/data";
import { App } from "./App.tsx";
import { INITIAL_DOC } from "./fixture.ts";
import { ASSET_DRAG_TYPE, encodeAssetDragPayload } from "./asset-drop.ts";
import type { SaveTarget } from "./save-session.ts";

let container: HTMLDivElement;
let root: Root | null = null;

const IMAGE_ID = "asset-img-3000x2000";
const PUBLIC_URL = "https://example.supabase.co/storage/v1/object/public/assets/p1/a1/big.png";

function asset(overrides: Partial<AssetSummary> = {}): AssetSummary {
  return {
    id: IMAGE_ID,
    projectId: "p1",
    fileName: "big.png",
    mimeType: "image/png",
    byteSize: 2_400_000,
    width: 3000,
    height: 2000,
    createdAtMs: 1_000,
    ...overrides,
  };
}

function mountTarget(options: { assets?: boolean } = {}): SaveTarget {
  const ops = {
    list: () => Promise.resolve({ ok: true, data: [asset()] } as DataResult<AssetSummary[]>),
    publicUrl: () => Promise.resolve({ ok: true, data: { url: PUBLIC_URL } } as DataResult<{ url: string }>),
    thumbUrl: () => Promise.resolve({ ok: false, error: { code: "NOT_FOUND", message: "没有缩略图" } }),
    remove: () => Promise.resolve({ ok: true, data: undefined } as DataResult<void>),
    upload: () =>
      Promise.resolve({ ok: false, error: { code: "VALIDATION", message: "不用" } } as DataResult<{
        assetId: string;
      }>),
  };
  return {
    projectId: "p1",
    api: {
      getDoc: () => Promise.resolve({ ok: false, error: { code: "NOT_FOUND", message: "无" } }),
      saveDoc: () => Promise.resolve({ ok: true, data: { version: 1 } }),
    } as unknown as SaveTarget["api"],
    ...(options.assets === false ? {} : { assets: ops }),
  } as unknown as SaveTarget;
}

function mount(target: SaveTarget): void {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  act(() => {
    root?.render(<App initialDoc={INITIAL_DOC} saveTarget={target} />);
  });
}

/** jsdom 没有 DataTransfer：给原生事件挂一个最小假货，够 React 与我们的代码读 */
function fakeDataTransfer(data: Record<string, string>, types?: string[]): Record<string, unknown> {
  const store = new Map(Object.entries(data));
  return {
    types: types ?? Object.keys(data),
    dropEffect: "none",
    effectAllowed: "unset",
    getData: (type: string) => store.get(type) ?? "",
    setData: (type: string, value: string) => {
      store.set(type, value);
    },
    setDragImage: () => undefined,
  };
}

function canvasArea(): HTMLElement {
  const node = document.querySelector<HTMLElement>('[data-role="editor-canvasarea"]');
  if (node === null) throw new Error("找不到画布区");
  return node;
}

function fireDrag(
  type: "dragover" | "dragleave" | "drop",
  dataTransfer: Record<string, unknown>,
  relatedTarget?: Node,
): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  if (relatedTarget !== undefined) {
    Object.defineProperty(event, "relatedTarget", { value: relatedTarget });
  }
  act(() => {
    canvasArea().dispatchEvent(event);
  });
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
}

function hits(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-role="ui-element-hit"]')];
}

function px(value: string): number {
  return Number.parseFloat(value);
}

function errorText(): string {
  return document.querySelector('[data-role="command-error-message"]')?.textContent ?? "";
}

function dropImage(payloadOverrides: Partial<Record<string, unknown>> = {}): void {
  const raw = encodeAssetDragPayload({
    id: IMAGE_ID,
    fileName: "big.png",
    mimeType: "image/png",
    width: 3000,
    height: 2000,
    ...payloadOverrides,
  } as Parameters<typeof encodeAssetDragPayload>[0]);
  fireDrag("drop", fakeDataTransfer({ [ASSET_DRAG_TYPE]: raw }, [ASSET_DRAG_TYPE]));
}

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container.remove();
  document.body.innerHTML = "";
  root = null;
});

describe("CAN-01 拖素材进画布", () => {
  beforeEach(() => {
    mount(mountTarget());
  });

  it("dragover 带着我们的 MIME 时出现落点提示框", () => {
    expect(document.querySelector('[data-role="canvas-drop-hint"]')).toBeNull();
    fireDrag("dragover", fakeDataTransfer({ [ASSET_DRAG_TYPE]: "{}" }, [ASSET_DRAG_TYPE]));
    expect(document.querySelector('[data-role="canvas-drop-hint"]')).not.toBeNull();
  });

  it("dragover 只有别的类型（比如从桌面拖文件）时不出提示框", () => {
    fireDrag("dragover", fakeDataTransfer({}, ["Files"]));
    expect(document.querySelector('[data-role="canvas-drop-hint"]')).toBeNull();
  });

  it("3000×2000 拖进 1280×720：装进 80% 框、保持 3:2、居中", async () => {
    const before = hits().length;
    dropImage();
    await settle();

    const after = hits();
    expect(after.length).toBe(before + 1);
    const added = after[after.length - 1];
    if (added === undefined) throw new Error("没有新元素的命中层");

    // 80% 框 = 1024×576 px；3000×2000 按高适配 → 864×576，左右各留 208、上留 72
    const width = px(added.style.width);
    const height = px(added.style.height);
    expect(width).toBeCloseTo(864, 3);
    expect(height).toBeCloseTo(576, 3);
    expect(width / height).toBeCloseTo(3 / 2, 6);
    expect(px(added.style.left)).toBeCloseTo(208, 3);
    expect(px(added.style.top)).toBeCloseTo(72, 3);
    // 不超出画布
    expect(width).toBeLessThanOrEqual(1280);
    expect(height).toBeLessThanOrEqual(720);
  });

  it("拖完提示框消失", async () => {
    fireDrag("dragover", fakeDataTransfer({ [ASSET_DRAG_TYPE]: "{}" }, [ASSET_DRAG_TYPE]));
    dropImage();
    await settle();
    expect(document.querySelector('[data-role="canvas-drop-hint"]')).toBeNull();
  });

  it("拖音频：拒绝并说明去「插入当前场景」，元素数量不变", async () => {
    const before = hits().length;
    dropImage({ mimeType: "audio/mpeg", fileName: "bgm.mp3" });
    await settle();
    expect(hits().length).toBe(before);
    expect(errorText()).toContain("只有图片和视频能插进画布");
  });

  it("载荷是坏 JSON：报错且不落库", async () => {
    const before = hits().length;
    fireDrag("drop", fakeDataTransfer({ [ASSET_DRAG_TYPE]: "{不是 JSON" }, [ASSET_DRAG_TYPE]));
    await settle();
    expect(hits().length).toBe(before);
    expect(errorText()).toContain("拖拽数据不完整");
  });

  it("素材宽高未知（0×0）：拒绝，不塞一个变形框", async () => {
    const before = hits().length;
    dropImage({ width: 0, height: 0 });
    await settle();
    expect(hits().length).toBe(before);
    expect(errorText()).toContain("没有像素尺寸");
  });

  it("没有素材服务（只读态）：拒绝并提示未连接", async () => {
    act(() => {
      root?.unmount();
    });
    container.remove();
    mount(mountTarget({ assets: false }));
    const before = hits().length;
    dropImage();
    await settle();
    expect(hits().length).toBe(before);
    expect(errorText()).toContain("素材服务没连上");
  });
});
