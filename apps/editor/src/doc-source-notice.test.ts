import { describe, expect, it } from "vitest";
import { describeDocSource } from "./doc-source-notice.ts";

describe("describeDocSource", () => {
  it("url → info，并提示改动不写回链接", () => {
    const notice = describeDocSource("url", "none");
    expect(notice.tone).toBe("info");
    expect(notice.detail).toContain("不会写回链接");
  });

  it("data → info", () => {
    expect(describeDocSource("data", "none").tone).toBe("info");
  });

  it("template → info，说明尚未绑定云端项目", () => {
    const notice = describeDocSource("template", "none");
    expect(notice.tone).toBe("info");
    expect(notice.title).toContain("模板");
    expect(notice.detail).toContain("云端项目");
  });

  it("fixture / none → warn，说明是开发默认形态", () => {
    const notice = describeDocSource("fixture", "none");
    expect(notice.tone).toBe("warn");
    expect(notice.title).toContain("示例文档");
  });

  it("fixture / no-env → warn，与 none 同属正常开发态", () => {
    expect(describeDocSource("fixture", "no-env").tone).toBe("warn");
  });

  it("bad-url-param → error，指向链接被截短", () => {
    const notice = describeDocSource("fixture", "bad-url-param");
    expect(notice.tone).toBe("error");
    expect(notice.detail).toContain("截短");
  });

  it("loader-failed 在线 → 指向缓存与刷新", () => {
    const notice = describeDocSource("fixture", "loader-failed", true);
    expect(notice.tone).toBe("error");
    expect(notice.detail).toContain("缓存");
    expect(notice.detail).not.toContain("离线");
  });

  it("get-doc-failed 在线 → 同时给「超时」与「project id」两条指引", () => {
    const notice = describeDocSource("fixture", "get-doc-failed", true);
    expect(notice.tone).toBe("error");
    expect(notice.detail).toContain("超时");
    expect(notice.detail).toContain("project id");
  });

  it("get-doc-failed 离线 → 只说离线，不给超时误导", () => {
    const notice = describeDocSource("fixture", "get-doc-failed", false);
    expect(notice.detail).toContain("离线");
    expect(notice.detail).not.toContain("超时");
  });
});
