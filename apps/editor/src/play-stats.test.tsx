/**
 * `P-08` 访问统计的读口（`play-stats.ts`）与面板（`PlayStatsPanel.tsx`）。
 *
 * 读口的判据都是"失败不许糊成一句"：401 指令牌、404 指归属、网络错误指不可达——
 * 三种的下一步动作完全不同。面板只验"点开才拉、三种态各不相同（空 / 有数 / 报错）"。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { readPlayStats } from "./play-stats.ts";
import { durationLabel, PlayStatsPanel } from "./PlayStatsPanel.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const config = { url: "http://127.0.0.1:54321", anonKey: "anon", accessToken: "access" };

function fakeFetch(status: number, body: unknown): { fetch: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const impl = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { fetch: impl, calls };
}

describe("readPlayStats", () => {
  it("200：原样解析四个数字与直方图", async () => {
    const { fetch, calls } = fakeFetch(200, {
      sessions: 12,
      avgWatchedMs: 8340,
      finishedSessions: 5,
      avgSceneCount: 3,
      buckets: [{ scene: 0, count: 4 }, { scene: 2, count: 8 }],
      truncated: false,
    });
    const result = await readPlayStats(config, "t".repeat(40), { fetch });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.sessions).toBe(12);
    expect(result.data.avgWatchedMs).toBe(8340);
    expect(result.data.buckets).toEqual([{ scene: 0, count: 4 }, { scene: 2, count: 8 }]);
    expect(calls[0]).toBe("http://127.0.0.1:54321/functions/v1/share-play-stats");
  });

  it("没有作者令牌：不发请求，直接说清要配哪个变量", async () => {
    const { fetch, calls } = fakeFetch(200, {});
    const result = await readPlayStats({ ...config, accessToken: undefined }, "t".repeat(40), { fetch });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("UNAUTHORIZED");
    expect(result.error.message).toContain("VITE_SUPABASE_ACCESS_TOKEN");
    expect(calls).toHaveLength(0);
  });

  it("401 / 404 / 503 三种失败给出三种不同的中文", async () => {
    const unauthorized = await readPlayStats(config, "t".repeat(40), { fetch: fakeFetch(401, {}).fetch });
    const notFound = await readPlayStats(config, "t".repeat(40), { fetch: fakeFetch(404, {}).fetch });
    const broken = await readPlayStats(config, "t".repeat(40), { fetch: fakeFetch(503, {}).fetch });
    expect(unauthorized.ok ? "" : unauthorized.error.message).toContain("访问令牌已失效");
    expect(notFound.ok ? "" : notFound.error.message).toContain("不属于当前账号");
    expect(broken.ok ? "" : broken.error.message).toContain("HTTP 503");
  });

  it("网络异常：NETWORK 而不是抛出", async () => {
    const thrown = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    const result = await readPlayStats(config, "t".repeat(40), { fetch: thrown });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("NETWORK");
  });

  it("结构不认识：VALIDATION，不把半个对象当统计", async () => {
    const result = await readPlayStats(config, "t".repeat(40), { fetch: fakeFetch(200, { sessions: 3 }).fetch });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("VALIDATION");
  });
});

describe("durationLabel", () => {
  it("不足 1s 给毫秒，超过给一位小数秒", () => {
    expect(durationLabel(0)).toBe("0ms");
    expect(durationLabel(820)).toBe("820ms");
    expect(durationLabel(8_340)).toBe("8.3s");
  });
});

describe("PlayStatsPanel", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => {
    const mounted = root;
    act(() => {
      mounted?.unmount();
    });
    root = null;
    container.remove();
  });

  function render(load: Parameters<typeof PlayStatsPanel>[0]["load"]): void {
    act(() => {
      root?.render(createElement(PlayStatsPanel, { token: "t".repeat(40), load }));
    });
  }

  function clickToggle(): void {
    const button = container.querySelector<HTMLButtonElement>('[data-role="play-stats-toggle"]');
    act(() => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  it("点开才拉数据；有数据时显示会话数、平均时长与跳出分布", async () => {
    let calls = 0;
    render(async () => {
      calls += 1;
      return {
        ok: true as const,
        data: {
          sessions: 8,
          avgWatchedMs: 12_400,
          finishedSessions: 3,
          avgSceneCount: 4,
          buckets: [{ scene: 0, count: 2 }, { scene: 3, count: 6 }],
          truncated: false,
        },
      };
    });
    expect(calls).toBe(0);
    clickToggle();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(calls).toBe(1);
    expect(container.querySelector('[data-role="play-stats-sessions"]')?.textContent).toContain("8");
    expect(container.querySelector('[data-role="play-stats-avg"]')?.textContent).toContain("12.4s");
    expect(container.querySelector('[data-role="play-stats-finished"]')?.textContent).toContain("3/8");
    expect(container.querySelectorAll('[data-role="play-stats-bucket"]')).toHaveLength(2);
  });

  it("0 场播放给一句人话，不画空柱子", async () => {
    render(async () => ({
      ok: true as const,
      data: { sessions: 0, avgWatchedMs: 0, finishedSessions: 0, avgSceneCount: 0, buckets: [], truncated: false },
    }));
    clickToggle();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.querySelector('[data-role="play-stats-empty"]')?.textContent).toContain("还没有播放记录");
    expect(container.querySelectorAll('[data-role="play-stats-bucket"]')).toHaveLength(0);
  });

  it("失败：把原因原文放出来", async () => {
    render(async () => ({ ok: false as const, error: { code: "UNAUTHORIZED" as const, message: "访问令牌已失效" } }));
    clickToggle();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.querySelector('[data-role="play-stats-error"]')?.textContent).toContain("令牌已失效");
  });
});
