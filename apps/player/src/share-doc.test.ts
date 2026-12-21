/**
 * `?s=` 路由的单测（Node + 假 fetch）。
 *
 * 不 mock supabase、不连库：这一层的契约就是「四个状态码如何翻译成人话」，
 * 真库那一侧已经由 data 层的 share-token / share-resolve e2e 覆盖。
 */
import { describe, expect, it } from "vitest";
import type { Doc } from "@repo/schema";
import {
  SHARE_NOT_FOUND_MESSAGE,
  fetchPublicDoc,
  fetchSharedDoc,
  publicDocEndpoint,
  readPublicSlug,
  readShareToken,
  shareDocEndpoint,
} from "./share-doc.ts";

const TOKEN = "a".repeat(64);
const BASE = "http://127.0.0.1:54321";
const ANON = "anon-key-for-tests";
const CFG = { url: BASE, anonKey: ANON };

const DOC_JSON = {
  version: 1,
  id: "doc_seed",
  title: "种子文档",
  canvas: { width: 1920, height: 1080 },
  scenes: [{ id: "scene_seed", name: "开场", duration: 5000 }],
};

function fakeFetch(status: number, body: unknown): typeof fetch {
  return (() =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    )) as unknown as typeof fetch;
}

describe("readShareToken", () => {
  it("没有 s= 返回 null：这条路由只认 ?s=", () => {
    expect(readShareToken("?doc=abc")).toBeNull();
    expect(readShareToken("")).toBeNull();
  });

  it("空白令牌当没写，不当「长度非法的令牌」", () => {
    expect(readShareToken("?s=%20%20")).toBeNull();
  });

  it("取到原样令牌（不 trim 掉内部字符）", () => {
    expect(readShareToken(`?s=${TOKEN}`)).toBe(TOKEN);
  });
});

describe("shareDocEndpoint", () => {
  it("指向 functions/v1/share-resolve，token 走 encodeURIComponent", () => {
    expect(shareDocEndpoint(BASE + "/", TOKEN)).toBe(`${BASE}/functions/v1/share-resolve?token=${TOKEN}`);
    expect(shareDocEndpoint(BASE, "a+b")).toContain("token=a%2Bb");
  });
});

describe("fetchSharedDoc 的状态翻译", () => {
  it("长度不在 32..128 直接拒，不发请求", async () => {
    let called = 0;
    const spy = (() => {
      called += 1;
      return Promise.resolve(new Response("{}"));
    }) as unknown as typeof fetch;
    const result = await fetchSharedDoc("short", CFG, spy);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("长度不合法");
    expect(called).toBe(0);
  });

  it("缺 VITE_SUPABASE_URL 时说清楚缺什么", async () => {
    const result = await fetchSharedDoc(TOKEN, { url: "", anonKey: ANON }, fakeFetch(200, {}));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("VITE_SUPABASE_URL");
  });

  it("404 → 与后端同一句话，不区分「不存在/已撤/已过期」", async () => {
    const result = await fetchSharedDoc(TOKEN, CFG, fakeFetch(404, { error: "share_not_found" }));
    expect(result).toEqual({ ok: false, message: SHARE_NOT_FOUND_MESSAGE });
  });

  it("400 → 令牌本身不合法", async () => {
    const result = await fetchSharedDoc(TOKEN, CFG, fakeFetch(400, { error: "invalid_token" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("不是合法的分享令牌");
  });

  it("其它非 2xx 带上状态码，便于对着服务端日志查", async () => {
    const result = await fetchSharedDoc(TOKEN, CFG, fakeFetch(500, { error: "lookup_failed" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("HTTP 500");
  });

  it("401 指向配置（VITE_SUPABASE_ANON_KEY），不说成「链接失效」", async () => {
    const result = await fetchSharedDoc(TOKEN, CFG, fakeFetch(401, { msg: "no API key" }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("VITE_SUPABASE_ANON_KEY");
      expect(result.message).not.toContain(SHARE_NOT_FOUND_MESSAGE);
    }
  });

  it("503 + BOOT_ERROR → 说「worker 没启动」，并且明确别拿容器 Up 当证据", async () => {
    const result = await fetchSharedDoc(TOKEN, CFG, fakeFetch(503, { code: "BOOT_ERROR" }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("BOOT_ERROR");
      expect(result.message).toContain("edge runtime");
    }
  });

  it("503 但没有 BOOT_ERROR → 网关无上游，不是 worker", async () => {
    const result = await fetchSharedDoc(TOKEN, CFG, fakeFetch(503, { msg: "no healthy upstream" }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("上游");
      expect(result.message).not.toContain("BOOT_ERROR");
    }
  });

  it("200 → parseDoc 出文档，version 一并带回", async () => {
    const result = await fetchSharedDoc(TOKEN, CFG, fakeFetch(200, { doc: DOC_JSON, version: 1 }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect((result.doc as Doc).id).toBe("doc_seed");
      expect(result.version).toBe(1);
    }
  });

  it("缺 VITE_SUPABASE_ANON_KEY 时说清楚缺什么：网关校验 API key，裸请求会 401", async () => {
    let called = 0;
    const spy = (() => {
      called += 1;
      return Promise.resolve(new Response("{}"));
    }) as unknown as typeof fetch;
    const result = await fetchSharedDoc(TOKEN, { url: BASE, anonKey: "" }, spy);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("VITE_SUPABASE_ANON_KEY");
    expect(called).toBe(0);
  });

  it("请求带 apikey 与 Authorization: Bearer <anonKey>（网关靠它们放行，不是靠令牌）", async () => {
    // 用数组而不是 `let seen: Headers | null`：TS 不跨回调追踪赋值，
    // 声明后立刻被赋 null 的变量在回调之后仍按 `null` 收窄，`seen?.get` 会退化成 `never`。
    const seen: Headers[] = [];
    const spy = ((_input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(new Headers(init?.headers));
      return Promise.resolve(
        new Response(JSON.stringify({ doc: DOC_JSON, version: 1 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }) as unknown as typeof fetch;
    const result = await fetchSharedDoc(TOKEN, CFG, spy);
    expect(result.ok).toBe(true);
    expect(seen.length).toBe(1);
    const first = seen[0];
    expect(first?.get("apikey")).toBe(ANON);
    expect(first?.get("authorization")).toBe(`Bearer ${ANON}`);
    expect(first?.get("accept")).toBe("application/json");
  });

  it("200 但 doc 不合法 → 报「文档不合法」，不当可用文档播", async () => {
    const result = await fetchSharedDoc(TOKEN, CFG, fakeFetch(200, { doc: { nope: true }, version: 1 }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("文档不合法");
  });
});

describe("T61：?p= 公开页", () => {
  const SLUG = "abcdefghjkmnpqrstvwxyz0123";

  it("readPublicSlug 只认 p=；空白当没写", () => {
    expect(readPublicSlug(`?p=${SLUG}`)).toBe(SLUG);
    expect(readPublicSlug("?p=%20")).toBeNull();
    expect(readPublicSlug("?s=" + TOKEN)).toBeNull();
    expect(readPublicSlug("")).toBeNull();
  });

  it("publicDocEndpoint 换成 slug 参数，不夹带 token", () => {
    expect(publicDocEndpoint(`${BASE}/`, SLUG)).toBe(
      `${BASE}/functions/v1/share-resolve?slug=${SLUG}`,
    );
    expect(publicDocEndpoint(BASE, SLUG)).not.toContain("token=");
  });

  it("slug 长度不在 22..64 直接拒，不发请求", async () => {
    let called = 0;
    const spy = (() => {
      called += 1;
      return Promise.resolve(new Response("{}", { status: 200 }));
    }) as unknown as typeof fetch;
    const result = await fetchPublicDoc("short", CFG, spy);
    expect(result.ok).toBe(false);
    expect(called).toBe(0);
    if (!result.ok) expect(result.message).toContain("?p= 长度不合法（5，应为 22..64）");
  });

  it("200 → tier=public，download 缺省按 true（老函数不许悄悄收紧）", async () => {
    const result = await fetchPublicDoc(SLUG, CFG, fakeFetch(200, { doc: DOC_JSON, version: 9, tier: "public" }));
    if (!result.ok) throw new Error(result.message);
    expect(result.tier).toBe("public");
    expect(result.version).toBe(9);
    expect(result.downloadAllowed).toBe(true);
  });

  it("download:false → downloadAllowed 为 false（只在明确 false 时才关）", async () => {
    const result = await fetchPublicDoc(
      SLUG,
      CFG,
      fakeFetch(200, { doc: DOC_JSON, version: 3, tier: "public", download: false }),
    );
    if (!result.ok) throw new Error(result.message);
    expect(result.downloadAllowed).toBe(false);
  });

  it("?s= 的返回也带 tier=link / download=true（两档同一个解析口）", async () => {
    const result = await fetchSharedDoc(TOKEN, CFG, fakeFetch(200, { doc: DOC_JSON, version: 1 }));
    if (!result.ok) throw new Error(result.message);
    expect(result.tier).toBe("link");
    expect(result.downloadAllowed).toBe(true);
  });

  it("400 时文案指向 ?p=（不是 ?s=），否则用户会去查错地方", async () => {
    const result = await fetchPublicDoc(SLUG, CFG, fakeFetch(400, { error: "invalid_slug" }));
    if (result.ok) throw new Error("400 不该成功");
    expect(result.message).toContain("?p=");
    expect(result.message).not.toContain("?s=");
  });
});
