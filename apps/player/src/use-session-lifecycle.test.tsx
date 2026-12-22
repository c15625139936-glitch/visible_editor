// @vitest-environment jsdom
/**
 * `useSessionLifecycle` 的回归用例：**StrictMode 的假卸载不许把会话结束掉**。
 *
 * 来源是真机数据，不是想象：本地栈第一次验收时库里两条会话
 * `ended_at_ms - started_at_ms` 分别是 96ms / 99ms、`watched_ms` 4ms / 140ms，
 * 而人明明停在播放页好几秒。原因是 `useEffect(() => () => playSession.stop(), [playSession])`
 * 在 StrictMode 下"挂载→立刻卸载→再挂载"，cleanup 直接把 end 发了。
 *
 * 判据很短：假卸载后 stop 一次都不能被调用；真卸载必须恰好调用一次。
 */
import { StrictMode, createElement } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import type { PlaySession } from "./play-session.ts";
import { useSessionLifecycle } from "./use-session-lifecycle.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function fakeSession(): { session: PlaySession; stop: ReturnType<typeof vi.fn> } {
  const stop = vi.fn();
  const session: PlaySession = {
    visit: () => undefined,
    finish: () => undefined,
    stop,
    sessionId: () => "sess",
  };
  return { session, stop };
}

function Host({ session }: { readonly session: PlaySession | undefined }): ReactNode {
  useSessionLifecycle(session);
  return null;
}

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
});

afterEach(() => {
  const mounted = root;
  act(() => {
    mounted?.unmount();
  });
  root = null;
  container.remove();
});

/** 把微任务抽干：钩子把 stop 推迟了一个微任务 */
async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
  });
}

describe("useSessionLifecycle", () => {
  it("StrictMode 的假卸载不发 end；真卸载恰好发一次", async () => {
    const { session, stop } = fakeSession();
    root = createRoot(container);
    act(() => {
      root?.render(createElement(StrictMode, null, createElement(Host, { session })));
    });
    await settle();
    // 挂载 + 假卸载 + 重挂载之后，一次 end 都不该有
    expect(stop).toHaveBeenCalledTimes(0);

    act(() => {
      root?.unmount();
    });
    await settle();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("没有 playSession（本地预览）时不报错", async () => {
    root = createRoot(container);
    act(() => {
      root?.render(createElement(StrictMode, null, createElement(Host, { session: undefined })));
    });
    await settle();
    act(() => {
      root?.unmount();
    });
    await settle();
    expect(container.textContent).toBe("");
  });
});
