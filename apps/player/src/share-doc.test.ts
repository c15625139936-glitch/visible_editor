/**
 * `?s=` 路由的单测（Node + 假 fetch）。
 *
 * 不 mock supabase、不连库：这一层的契约就是「四个状态码如何翻译成人话」，
 * 真库那一侧已经由 data 层的 share-token / share-resolve e2e 覆盖。
 */
import { describe, expect, it } from "vitest";
import type { Doc } from "@repo/schema";
import { SHARE_NOT_FOUND_MESSAGE, fetchSharedDoc, readShareToken, shareDocEndpoint } from "./share-doc.ts";

const TOKEN = "a".repeat(64);
const BASE = "http://127.0.0.1:54321";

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
    const result = await fetchSharedDoc("short", BASE, spy);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("长度不合法");
    expect(called).toBe(0);
  });

  it("缺 VITE_SUPABASE_URL 时说清楚缺什么", async () => {
    const result = await fetchSharedDoc(TOKEN, "", fakeFetch(200, {}));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("VITE_SUPABASE_URL");
  });

  it("404 → 与后端同一句话，不区分「不存在/已撤/已过期」", async () => {
    const result = await fetchSharedDoc(TOKEN, BASE, fakeFetch(404, { error: "share_not_found" }));
    expect(result).toEqual({ ok: false, message: SHARE_NOT_FOUND_MESSAGE });
  });

  it("400 → 令牌本身不合法", async () => {
    const result = await fetchSharedDoc(TOKEN, BASE, fakeFetch(400, { error: "invalid_token" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("不是合法的分享令牌");
  });

  it("其它非 2xx 带上状态码，便于对着服务端日志查", async () => {
    const result = await fetchSharedDoc(TOKEN, BASE, fakeFetch(500, { error: "lookup_failed" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("HTTP 500");
  });

  it("200 → parseDoc 出文档，version 一并带回", async () => {
    const result = await fetchSharedDoc(TOKEN, BASE, fakeFetch(200, { doc: DOC_JSON, version: 1 }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect((result.doc as Doc).id).toBe("doc_seed");
      expect(result.version).toBe(1);
    }
  });

  it("200 但 doc 不合法 → 报「文档不合法」，不当可用文档播", async () => {
    const result = await fetchSharedDoc(TOKEN, BASE, fakeFetch(200, { doc: { nope: true }, version: 1 }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("文档不合法");
  });
});
