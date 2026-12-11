import { describe, expect, it } from "vitest";
import { INITIAL_DOC } from "./fixture.ts";
import { decodeDocFromUrlParam, encodeDocToUrlParam } from "./share-link.ts";

describe("分享链接编解码", () => {
  it("往返后与原文档深度相等，中文一个字都不变", () => {
    const param = encodeDocToUrlParam(INITIAL_DOC);
    const restored = decodeDocFromUrlParam(param);
    expect(restored).toEqual(INITIAL_DOC);
    expect(restored.title).toBe("示例演示");
    expect(restored.scenes[0]?.elements[0]?.type).toBe("text");
  });

  it("产物只含 base64url 字符，可安全放进 query（无 + / =）", () => {
    expect(encodeDocToUrlParam(INITIAL_DOC)).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});
