/**
 * T47 项目连接态的映射用例。
 *
 * 最要紧的一条是第 2 例：**没有 ?project= 时 `reason` 会是 `get-doc-failed`**
 * （`readProjectId` 退回字面量 "demo"，`getDoc("demo")` 必然失败）。
 * 也就是"没给 id"会被伪装成"读失败"——判据必须先判 `hasProjectParam`。
 */
import { describe, expect, it } from "vitest";
import { EXAMPLE_PROJECT_ID, projectStateOf } from "./project-state.ts";

describe("projectStateOf", () => {
  it("云端文档：connected，不出现入口", () => {
    const state = projectStateOf({ source: "data", reason: "none", hasProjectParam: true });
    expect(state.kind).toBe("connected");
    expect(state.connected).toBe(true);
    expect(state.label).toBe("已连接项目");
    expect(state.code).toBe("doc-source=data reason=none");
  });

  it("没有 ?project= 时，即使 reason 是 get-doc-failed，也判成 no-project-param", () => {
    const state = projectStateOf({ source: "fixture", reason: "get-doc-failed", hasProjectParam: false });
    expect(state.kind).toBe("no-project-param");
    expect(state.connected).toBe(false);
    expect(state.label).toBe("未连接项目");
    expect(state.detail).toContain("?project=");
    expect(state.fix).toContain(EXAMPLE_PROJECT_ID);
  });

  it("有 id 但缺 env：no-env，指引落在 .env.local", () => {
    const state = projectStateOf({ source: "fixture", reason: "no-env", hasProjectParam: true });
    expect(state.kind).toBe("no-env");
    expect(state.detail).toContain("VITE_SUPABASE_URL");
    expect(state.fix).toContain(".env.local");
  });

  it("有 id 有 env 但读失败：read-failed，在线时提示核对 id 与后端", () => {
    const state = projectStateOf({ source: "fixture", reason: "get-doc-failed", hasProjectParam: true });
    expect(state.kind).toBe("read-failed");
    expect(state.detail).toContain("没读出来");
    expect(state.fix).toContain(EXAMPLE_PROJECT_ID);
  });

  it("离线时的 read-failed 说的是离线，不是超时", () => {
    const state = projectStateOf({
      source: "fixture",
      reason: "get-doc-failed",
      hasProjectParam: true,
      online: false,
    });
    expect(state.kind).toBe("read-failed");
    expect(state.detail).toContain("离线");
  });

  it("坏掉的 ?doc= 参数：label 直接说链接参数读不出", () => {
    const state = projectStateOf({ source: "fixture", reason: "bad-url-param", hasProjectParam: false });
    expect(state.kind).toBe("read-failed");
    expect(state.label).toBe("链接参数读不出");
  });

  it("分享链接文档：local-doc，说明只读不落盘", () => {
    const state = projectStateOf({ source: "url", reason: "none", hasProjectParam: false });
    expect(state.kind).toBe("local-doc");
    expect(state.detail).toContain("只读快照");
  });

  it("模板新建：template-doc", () => {
    const state = projectStateOf({ source: "template", reason: "none", hasProjectParam: false });
    expect(state.kind).toBe("template-doc");
    expect(state.detail).toContain("模板");
  });

  it("每一种状态的 code 都与 doc-source 提示条同口径", () => {
    const samples = [
      projectStateOf({ source: "data", reason: "none", hasProjectParam: true }),
      projectStateOf({ source: "fixture", reason: "get-doc-failed", hasProjectParam: false }),
      projectStateOf({ source: "fixture", reason: "no-env", hasProjectParam: true }),
      projectStateOf({ source: "url", reason: "none", hasProjectParam: false }),
    ];
    for (const state of samples) {
      expect(state.code).toMatch(/^doc-source=\w+ reason=[\w-]+$/);
    }
  });
});
