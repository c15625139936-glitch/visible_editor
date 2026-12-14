import { describe, expect, it, vi } from "vitest";
import type { Doc } from "@repo/schema";
import { INITIAL_DOC } from "./fixture.ts";
import { encodeDocToUrlParam } from "./share-link.ts";
import { loadEditorDoc, type DocReader } from "./doc-source.ts";

function readerOf(doc: Doc, version = 3): DocReader {
  return { getDoc: async () => ({ ok: true, data: { doc, version } }) };
}

describe("loadEditorDoc", () => {
  it("getDoc 挂住不返回时按 readTimeoutMs 降级 get-doc-failed，不卡首屏", async () => {
    const loadReader = vi.fn(async () => ({
      getDoc: () => new Promise<never>(() => undefined),
    }));
    const started = Date.now();
    const loaded = await loadEditorDoc({
      search: "",
      env: { url: "http://127.0.0.1:54321", key: "k" },
      loadReader,
      readTimeoutMs: 30,
    });
    expect(loaded.source).toBe("fixture");
    expect(loaded.reason).toBe("get-doc-failed");
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("无 doc 参数、无 env → fixture / no-env，且不触发 loader", async () => {
    const loadReader = vi.fn();
    const loaded = await loadEditorDoc({ search: "", env: {}, loadReader });
    expect(loaded.source).toBe("fixture");
    expect(loaded.reason).toBe("no-env");
    expect(loaded.doc).toEqual(INITIAL_DOC);
    expect(loadReader).not.toHaveBeenCalled();
  });

  it("有 doc 参数 → url，且既不 loader 也不 getDoc", async () => {
    const param = encodeDocToUrlParam(INITIAL_DOC);
    const loadReader = vi.fn();
    const loaded = await loadEditorDoc({
      search: `?doc=${param}`,
      env: { url: "https://example.test", key: "anon" },
      loadReader,
    });
    expect(loaded.source).toBe("url");
    expect(loaded.doc).toEqual(INITIAL_DOC);
    expect(loadReader).not.toHaveBeenCalled();
  });

  it("doc 参数非法 → fixture / bad-url-param，不抛", async () => {
    const loaded = await loadEditorDoc({ search: "?doc=@@@", env: {}, loadReader: vi.fn() });
    expect(loaded.source).toBe("fixture");
    expect(loaded.reason).toBe("bad-url-param");
    expect(loaded.doc).toEqual(INITIAL_DOC);
  });

  it("env 齐备但 getDoc 返回 ok:false → fixture / get-doc-failed", async () => {
    const loadReader = vi.fn(
      async (): Promise<DocReader> => ({ getDoc: async () => ({ ok: false, error: { code: "NETWORK" } }) }),
    );
    const loaded = await loadEditorDoc({
      search: "",
      env: { url: "https://example.test", key: "anon" },
      loadReader,
    });
    expect(loaded.source).toBe("fixture");
    expect(loaded.reason).toBe("get-doc-failed");
    expect(loaded.doc).toEqual(INITIAL_DOC);
  });

  it("env 齐备且 getDoc 成功 → data，doc 来自记录、projectId 来自 query", async () => {
    const remote: Doc = { ...INITIAL_DOC, title: "远程文档" };
    const loadReader = vi.fn(async (): Promise<DocReader> => readerOf(remote, 7));
    const loaded = await loadEditorDoc({
      search: "?project=p-1",
      env: { url: "https://example.test", key: "anon" },
      loadReader,
    });
    expect(loaded.source).toBe("data");
    expect(loaded.projectId).toBe("p-1");
    expect(loaded.doc.title).toBe("远程文档");
  });

  it("loader 自身抛错 → fixture / loader-failed", async () => {
    const loadReader = vi.fn(async (): Promise<DocReader> => {
      throw new Error("chunk load failed");
    });
    const loaded = await loadEditorDoc({
      search: "",
      env: { url: "https://example.test", key: "anon" },
      loadReader,
    });
    expect(loaded.source).toBe("fixture");
    expect(loaded.reason).toBe("loader-failed");
  });
});
