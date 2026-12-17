/**
 * T36-d 入口裁决：令牌优先是**写死的规则**，不是 main.tsx 里的求值顺序。
 */
import { describe, expect, it } from "vitest";
import { readExportIntent, resolvePlayerSource } from "./doc-route.ts";

const TOKEN = "a".repeat(72);
const DOC = "QUJD";

describe("resolvePlayerSource", () => {
  it("只有 ?s=：走分享令牌", () => {
    const source = resolvePlayerSource(`?s=${TOKEN}`);
    expect(source.kind).toBe("share");
    if (source.kind !== "share") throw new Error("应为 share");
    expect(source.token).toBe(TOKEN);
    expect(source.ignoredDocParam).toBe(false);
  });

  it("?s= 与 ?doc= 同现：令牌胜出，并如实上报忽略了 doc 参数", () => {
    const source = resolvePlayerSource(`?doc=${DOC}&s=${TOKEN}`);
    expect(source.kind).toBe("share");
    if (source.kind !== "share") throw new Error("应为 share");
    expect(source.token).toBe(TOKEN);
    expect(source.ignoredDocParam).toBe(true);
  });

  it("顺序反过来也一样（参数顺序不许影响裁决）", () => {
    const source = resolvePlayerSource(`?s=${TOKEN}&doc=${DOC}`);
    expect(source.kind).toBe("share");
    if (source.kind !== "share") throw new Error("应为 share");
    expect(source.ignoredDocParam).toBe(true);
  });

  it("只有 ?doc=：走本地预览", () => {
    expect(resolvePlayerSource(`?doc=${DOC}`)).toEqual({ kind: "doc" });
  });

  it("空白 ?s= 当没写：笔误不该把一条 doc 链接判成令牌链接", () => {
    expect(resolvePlayerSource(`?s=%20&doc=${DOC}`)).toEqual({ kind: "doc" });
  });

  it("什么都没有：仍走 doc 分支，由 doc-source 给出「缺少 ?doc=」的原文", () => {
    expect(resolvePlayerSource("")).toEqual({ kind: "doc" });
  });
});

describe("T40-e：`#doc=` 同样让位于令牌", () => {
  it("?s= 与 #doc= 同现：令牌胜出，并上报忽略了 doc 参数", () => {
    const source = resolvePlayerSource(`?s=${TOKEN}`, `#doc=${DOC}`);
    expect(source.kind).toBe("share");
    if (source.kind !== "share") throw new Error("应为 share");
    expect(source.ignoredDocParam).toBe(true);
  });

  it("只有 #doc=：走 doc 分支", () => {
    const source = resolvePlayerSource("", `#doc=${DOC}`);
    expect(source.kind).toBe("doc");
  });
});

describe("readExportIntent（EXP-08）", () => {
  it("export=1 才算开", () => {
    expect(readExportIntent("?s=x&export=1")).toBe(true);
    expect(readExportIntent("?doc=y&export=1")).toBe(true);
  });

  it("export=0 / export=true / export= / 不写：都不开", () => {
    for (const search of ["?s=x&export=0", "?s=x&export=true", "?s=x&export=", "?s=x"]) {
      expect(readExportIntent(search)).toBe(false);
    }
  });
});
