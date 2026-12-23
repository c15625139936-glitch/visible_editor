/**
 * `P-08` 访问统计的**时间窗**（全部 / 最近 7 天）。
 *
 * 口径只有一条：**窗口由服务端过滤 `started_at_ms` 后在聚合前生效，客户端只决定"请求哪个窗口"，
 * 并且界面上显示的是服务端回来的 `windowDays`，不是自己请求的那个数**。
 * 理由是两边可能不一致：请求 `days=3`、老版本函数不认、或者策略收紧，回包的 `windowDays`
 * 才是这一刻数字的真实含义。所以这里的判据刻意分成两层——
 * ① 请求体：传 7 就带 `days: 7`，不传就**不带这个键**（不是带 null，URL 语义要干净）；
 * ② 显示：面板高亮与文案跟**回包**走。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import type { DataResult } from "@repo/data";
import { readPlayStats } from "./play-stats.ts";
import type { PlayStats } from "./play-stats.ts";
import { PlayStatsPanel } from "./PlayStatsPanel.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const config = { url: "http://127.0.0.1:54321", anonKey: "anon", accessToken: "access" };

/** 抓到的不只是 URL，还要请求体：`days` 是 body 里的字段 */
function spyFetch(body: unknown): { fetch: typeof fetch; bodies: string[] } {
  const bodies: string[] = [];
  const impl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(typeof init?.body === "string" ? init.body : "");
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return { fetch: impl, bodies };
}

const FULL_BODY = {
  sessions: 9,
  avgWatchedMs: 6000,
  finishedSessions: 4,
  avgSceneCount: 2,
  buckets: [{ scene: 0, count: 5 }],
  truncated: false,
};

describe("readPlayStats 的时间窗", () => {
  it("传 days=7：请求体里带 days:7", async () => {
    const spy = spyFetch({ ...FULL_BODY, windowDays: 7 });
    const result = await readPlayStats(config, "t".repeat(40), { fetch: spy.fetch, days: 7 });
    expect(result.ok).toBe(true);
    expect(JSON.parse(spy.bodies[0] ?? "")).toEqual({ token: "t".repeat(40), days: 7 });
  });

  it("不传 days：请求体里**没有** days 键（不是 null）", async () => {
    const spy = spyFetch(FULL_BODY);
    await readPlayStats(config, "t".repeat(40), { fetch: spy.fetch });
    const body = JSON.parse(spy.bodies[0] ?? "") as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["token"]);
    expect("days" in body).toBe(false);
  });

  it("传 days=null 与不传等价：请求体同样没有 days 键", async () => {
    const spy = spyFetch(FULL_BODY);
    await readPlayStats(config, "t".repeat(40), { fetch: spy.fetch, days: null });
    expect(JSON.parse(spy.bodies[0] ?? "")).toEqual({ token: "t".repeat(40) });
  });

  it("窗口取回包：回 windowDays:7 就是 7；不回就是 null", async () => {
    const windowed = await readPlayStats(config, "t".repeat(40), {
      fetch: spyFetch({ ...FULL_BODY, windowDays: 7 }).fetch,
      days: 7,
    });
    const whole = await readPlayStats(config, "t".repeat(40), { fetch: spyFetch(FULL_BODY).fetch });
    expect(windowed.ok && windowed.data.windowDays).toBe(7);
    expect(whole.ok && whole.data.windowDays).toBeNull();
  });

  it("请求 3 天但服务端只认 7 天：数字按回包的 windowDays 解释，客户端不硬扛", async () => {
    // 服务端不认 3，按全部算 → 回 windowDays:null；这一层不该因为"我要了 3"就当成 3 天
    const result = await readPlayStats(config, "t".repeat(40), {
      fetch: spyFetch({ ...FULL_BODY, windowDays: null }).fetch,
      days: 3,
    });
    expect(result.ok && result.data.windowDays).toBeNull();
  });
});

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

function stats(windowDays: number | null, sessions = 8): PlayStats {
  return {
    sessions,
    avgWatchedMs: 12_400,
    finishedSessions: 3,
    avgSceneCount: 4,
    buckets: [{ scene: 0, count: sessions }],
    truncated: false,
    windowDays,
  };
}

function render(load: Parameters<typeof PlayStatsPanel>[0]["load"]): void {
  act(() => {
    root?.render(createElement(PlayStatsPanel, { token: "t".repeat(40), load }));
  });
}

function click(role: string, days?: string): void {
  const selector = days === undefined ? `[data-role="${role}"]` : `[data-role="${role}"][data-days="${days}"]`;
  const button = container.querySelector<HTMLButtonElement>(selector);
  act(() => {
    button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("统计面板的时间窗按钮", () => {
  it("两个按钮：默认「全部」高亮；点「最近 7 天」带 7 再请求一次", async () => {
    const calls: (number | null)[] = [];
    render(async (_token, days) => {
      calls.push(days);
      return { ok: true as const, data: stats(days) };
    });
    click("play-stats-toggle");
    await settle();
    expect(calls).toEqual([null]);
    expect(container.querySelector('[data-role="play-stats-window"][data-days="all"]')?.getAttribute("data-active")).toBe("true");

    click("play-stats-window", "7");
    await settle();
    expect(calls).toEqual([null, 7]);
    expect(container.querySelector('[data-role="play-stats-window"][data-days="7"]')?.getAttribute("data-active")).toBe("true");
    expect(container.querySelector('[data-role="play-stats-window"][data-days="all"]')?.getAttribute("data-active")).toBe("false");
  });

  it("点已是当前的窗口：不重复请求（同一个数不该打两次函数）", async () => {
    const calls: (number | null)[] = [];
    render(async (_token, days) => {
      calls.push(days);
      return { ok: true as const, data: stats(days) };
    });
    click("play-stats-toggle");
    await settle();
    click("play-stats-window", "all");
    await settle();
    expect(calls).toEqual([null]);
  });

  it("切回「全部」：再请求一次且窗口回到 null", async () => {
    const calls: (number | null)[] = [];
    render(async (_token, days) => {
      calls.push(days);
      return { ok: true as const, data: stats(days) };
    });
    click("play-stats-toggle");
    await settle();
    click("play-stats-window", "7");
    await settle();
    click("play-stats-window", "all");
    await settle();
    expect(calls).toEqual([null, 7, null]);
  });

  it("7 天窗口下 0 场：文案点明是窗口内没有，不是从没有过", async () => {
    render(async (_token, days) => ({ ok: true as const, data: stats(days, 0) }));
    click("play-stats-toggle");
    await settle();
    click("play-stats-window", "7");
    await settle();
    const text = container.querySelector('[data-role="play-stats-empty"]')?.textContent ?? "";
    expect(text).toContain("最近 7 天没有播放记录");
    expect(text).not.toContain("把链接发出去");
  });

  it("全部窗口下 0 场：保留原来那句引导", async () => {
    render(async () => ({ ok: true as const, data: stats(null, 0) }));
    click("play-stats-toggle");
    await settle();
    expect(container.querySelector('[data-role="play-stats-empty"]')?.textContent).toContain("把链接发出去");
  });

  it("窗口内数字独立渲染：7 天只有 2 场就显示 2，不显示全量的 8", async () => {
    render(
      async (_token, days): Promise<DataResult<PlayStats>> => ({
        ok: true as const,
        data: stats(days, days === 7 ? 2 : 8),
      }),
    );
    click("play-stats-toggle");
    await settle();
    expect(container.querySelector('[data-role="play-stats-sessions"]')?.textContent).toContain("8");
    click("play-stats-window", "7");
    await settle();
    expect(container.querySelector('[data-role="play-stats-sessions"]')?.textContent).toContain("2");
    expect(container.querySelector('[data-role="play-stats-sessions"]')?.textContent).not.toContain("8");
  });
});
