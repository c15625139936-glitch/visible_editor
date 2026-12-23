/**
 * `P-08` 播放会话上报（`play-session.ts`）。
 *
 * 判据都断言"发了几个请求、带什么 body"，因为这条链路的价值全在"记对了没有"：
 * ① 开始时带上凭据、拿回 sessionId；
 * ② `visit` 取最远的一幕，`finish` 与 visit 独立；
 * ③ `stop` 只发一次 end（`pagehide` 与 `visibilitychange` 会同时来）；
 * ④ 切到后台只**暂停**计时（不发 end），回前台继续累计；会话到 `pagehide` 才结束；
 * ⑤ 开始失败时一切静默：不上报、不抛错（统计不能影响播放）；
 * ⑥ 还没拿到 sessionId 就 `stop()`，要等 start 回来再补一次 end——否则这次观看永远"未结束"。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startPlaySession } from "./play-session.ts";

interface Call {
  readonly url: string;
  readonly body: Record<string, unknown>;
  readonly keepalive: boolean | undefined;
}

function fakeFetch(handler: (url: string) => { status: number; body: unknown }): {
  fetch: typeof fetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      keepalive: init?.keepalive,
    });
    const result = handler(url);
    return new Response(JSON.stringify(result.body), { status: result.status });
  }) as typeof fetch;
  return { fetch: impl, calls };
}

function fakeDoc(visibility: DocumentVisibilityState = "visible"): {
  doc: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;
  emit: (type: string) => void;
  setVisibility: (next: DocumentVisibilityState) => void;
} {
  let state = visibility;
  const handlers = new Map<string, Set<() => void>>();
  return {
    doc: {
      get visibilityState() {
        return state;
      },
      addEventListener: (type: string, fn: () => void) => {
        const set = handlers.get(type) ?? new Set();
        set.add(fn);
        handlers.set(type, set);
      },
      removeEventListener: (type: string, fn: () => void) => {
        handlers.get(type)?.delete(fn);
      },
    } as unknown as Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">,
    emit: (type) => {
      for (const fn of handlers.get(type) ?? []) fn();
    },
    setVisibility: (next) => {
      state = next;
    },
  };
}

/** 把微任务队列抽干：`begin()` 里隔着 fetch + response.json() 两层 await */
async function flush(): Promise<void> {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}

const config = { url: "http://localhost:54321", anonKey: "anon", credential: { token: "t".repeat(40) } };

describe("play-session", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("开始：POST 带凭据，拿回 sessionId；end 带最远一幕与是否看完", async () => {
    const { doc } = fakeDoc();
    const { fetch, calls } = fakeFetch((url) =>
      url.endsWith("/share-play-start")
        ? { status: 200, body: { sessionId: "11111111-1111-1111-1111-111111111111" } }
        : { status: 200, body: { stored: true } },
    );
    const session = startPlaySession(config, { fetch, doc, now: () => 1_000 });
    await flush();
    expect(calls[0]?.url).toContain("/share-play-start");
    expect(calls[0]?.body).toEqual({ token: "t".repeat(40) });
    expect(session.sessionId()).toBe("11111111-1111-1111-1111-111111111111");

    session.visit(0, 4);
    session.visit(2, 4);
    session.visit(1, 4);
    session.finish();
    session.stop();

    const end = calls[1];
    expect(end?.url).toContain("/share-play-end");
    expect(end?.body["sessionId"]).toBe("11111111-1111-1111-1111-111111111111");
    expect(end?.body["maxScene"]).toBe(2);
    expect(end?.body["sceneCount"]).toBe(4);
    expect(end?.body["finished"]).toBe(true);
    // 页面卸载路径必须带 keepalive，否则浏览器直接把请求掐掉
    expect(end?.keepalive).toBe(true);
    expect(end?.body["final"]).toBe(true);
  });

  it("stop 两次只发一次 end；随后再来 visibilitychange 也不重复", async () => {
    const { doc, emit } = fakeDoc();
    const { fetch, calls } = fakeFetch((url) =>
      url.endsWith("/share-play-start")
        ? { status: 200, body: { sessionId: "22222222-2222-2222-2222-222222222222" } }
        : { status: 200, body: { stored: true } },
    );
    const session = startPlaySession(config, { fetch, doc, now: () => 0 });
    await flush();
    session.stop();
    session.stop();
    emit("pagehide");
    expect(calls.filter((call) => call.url.includes("share-play-end"))).toHaveLength(1);
  });

  it("心跳每 5s 落一次进度（final=false），离开时再发一次 final=true", async () => {
    const { doc, emit } = fakeDoc();
    let clock = 0;
    const { fetch, calls } = fakeFetch((url) =>
      url.endsWith("/share-play-start")
        ? { status: 200, body: { sessionId: "55555555-5555-5555-5555-555555555555" } }
        : { status: 200, body: { stored: true } },
    );
    startPlaySession(config, { fetch, doc, now: () => clock });
    await flush();

    // 2s 首落 + 5s 心跳：都是 final=false，都不带 keepalive
    const ends = (): Call[] => calls.filter((call) => call.url.includes("share-play-end"));
    clock = 2_000;
    vi.advanceTimersByTime(2_000);
    await flush();
    expect(ends().map((call) => call.body["watchedMs"])).toEqual([2_000]);

    clock = 5_000;
    vi.advanceTimersByTime(3_000);
    await flush();
    expect(ends().map((call) => call.body["watchedMs"])).toEqual([2_000, 5_000]);
    expect(ends().every((call) => call.body["final"] === false)).toBe(true);
    // 心跳在页面还活着时发，不需要 keepalive
    expect(ends().every((call) => call.keepalive === false)).toBe(true);

    // 第二个心跳（10s 处），然后离开：最后一个必须是 final，且带上累计时长
    clock = 10_000;
    vi.advanceTimersByTime(5_000);
    await flush();
    expect(ends()).toHaveLength(3);
    expect(ends()[2]?.body["watchedMs"]).toBe(10_000);

    clock = 11_000;
    emit("pagehide");
    await flush();
    expect(ends()).toHaveLength(4);
    expect(ends()[3]?.body["final"]).toBe(true);
    expect(ends()[3]?.body["watchedMs"]).toBe(11_000);
    // 封口之后再有心跳也不该再发
    clock = 20_000;
    vi.advanceTimersByTime(20_000);
    await flush();
    expect(ends()).toHaveLength(4);
  });

  it("2s 就有第一次落库：看 3 秒就关也不会记成 0", async () => {
    const { doc } = fakeDoc();
    let clock = 0;
    const { fetch, calls } = fakeFetch((url) =>
      url.endsWith("/share-play-start")
        ? { status: 200, body: { sessionId: "66666666-6666-6666-6666-666666666666" } }
        : { status: 200, body: { stored: true } },
    );
    startPlaySession(config, { fetch, doc, now: () => clock });
    await flush();

    // 2s 处首次落库（不是等 5s 心跳）
    clock = 2_000;
    vi.advanceTimersByTime(2_000);
    await flush();
    const ends = calls.filter((call) => call.url.includes("share-play-end"));
    expect(ends).toHaveLength(1);
    expect(ends[0]?.body["watchedMs"]).toBe(2_000);
    expect(ends[0]?.body["final"]).toBe(false);
  });

  it("切到后台只暂停计时、不发 end；回前台继续累计；后台时段不计入 watchedMs", async () => {
    const { doc, emit, setVisibility } = fakeDoc();
    let clock = 0;
    const { fetch, calls } = fakeFetch((url) =>
      url.endsWith("/share-play-start")
        ? { status: 200, body: { sessionId: "33333333-3333-3333-3333-333333333333" } }
        : { status: 200, body: { stored: true } },
    );
    startPlaySession(config, { fetch, doc, now: () => clock });
    await flush();

    // 走满 2s 首落，再到 4s 切后台：这一刻只采样，不发封口
    clock = 2_000;
    vi.advanceTimersByTime(2_000);
    await flush();
    clock = 4_000;
    vi.advanceTimersByTime(2_000);
    setVisibility("hidden");
    emit("visibilitychange");
    // 期间只有 final=false 的进度落库，一次封口都没有
    expect(calls.some((call) => call.url.includes("share-play-end") && call.body["final"] === true)).toBe(false);

    // 后台挂了 6s（完全不累计），回前台再走 2s
    clock = 10_000;
    setVisibility("visible");
    emit("visibilitychange");
    clock = 12_000;
    emit("pagehide");

    const end = calls.filter((call) => call.url.includes("share-play-end")).at(-1);
    expect(end).toBeDefined();
    // 4s（切后台前）+ 2s（回前台后）= 6s；中间 6s 后台不算
    expect(end?.body["watchedMs"]).toBe(6_000);
  });

  it("开始失败（500）：不发 end、不抛错、sessionId 为 null", async () => {
    const { doc } = fakeDoc();
    const { fetch, calls } = fakeFetch(() => ({ status: 500, body: { error: "insert_failed" } }));
    const session = startPlaySession(config, { fetch, doc, now: () => 0 });
    await flush();
    expect(session.sessionId()).toBeNull();
    expect(() => {
      session.visit(3, 5);
      session.stop();
    }).not.toThrow();
    expect(calls.filter((call) => call.url.includes("share-play-end"))).toHaveLength(0);
  });

  it("还没拿到 sessionId 就 stop：等 start 回来补一次 end", async () => {
    const { doc } = fakeDoc();
    const pending: Array<() => void> = [];
    const calls: string[] = [];
    const fake = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("share-play-start")) {
        // 第一次调用时挂起，模拟"网络还在飞"
        await new Promise<void>((resolve) => {
          pending.push(resolve);
        });
        return new Response(JSON.stringify({ sessionId: "44444444-4444-4444-4444-444444444444" }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ stored: true }), { status: 200 });
    }) as typeof fetch;

    const session = startPlaySession(config, { fetch: fake, doc, now: () => 0 });
    session.visit(1, 3);
    session.stop();
    expect(calls.filter((url) => url.includes("share-play-end"))).toHaveLength(0);

    for (const resolve of pending) resolve();
    await flush();
    await Promise.resolve();
    expect(calls.filter((url) => url.includes("share-play-end"))).toHaveLength(1);
  });
});
