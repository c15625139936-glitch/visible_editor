import { describe, expect, it } from "vitest";
import { LOCAL_DOC_PARAM_MAX, planExportLink, planStillLink } from "./export-link.ts";

describe("EXP-08 导出链接", () => {
  it("有活令牌：走 ?s= 并带 export=1", () => {
    expect(planExportLink("http://localhost:5174/", { kind: "share", token: "abc-_9" })).toEqual({
      ok: true,
      url: "http://localhost:5174/?s=abc-_9&export=1",
    });
  });

  it("令牌做 URL 编码（`-_` 不该被二次解释）", () => {
    const plan = planExportLink("http://x", { kind: "share", token: "a/b+c=" });
    expect(plan.ok && plan.url).toBe("http://x/?s=a%2Fb%2Bc%3D&export=1");
  });

  it("没有令牌：退回 ?doc=，同样带 export=1", () => {
    expect(planExportLink("http://x/", { kind: "local", docParam: "eyJhIjoxfQ" })).toEqual({
      ok: true,
      url: "http://x/?doc=eyJhIjoxfQ&export=1",
    });
  });

  it("恰好等于上限放行，超一个字符就拒绝并给出「先分享」的出路", () => {
    const justFit = "a".repeat(LOCAL_DOC_PARAM_MAX);
    expect(planExportLink("http://x", { kind: "local", docParam: justFit }).ok).toBe(true);
    const tooBig = planExportLink("http://x", { kind: "local", docParam: `${justFit}a` });
    expect(tooBig.ok).toBe(false);
    expect(tooBig.ok ? "" : tooBig.reason).toContain("先分享再导出");
  });

  it("空令牌 / 空快照不放行：不生成一条注定打不开的链接", () => {
    expect(planExportLink("http://x", { kind: "share", token: "  " }).ok).toBe(false);
    expect(planExportLink("http://x", { kind: "local", docParam: "" }).ok).toBe(false);
  });

  it("base 尾斜杠折叠成一个", () => {
    const plan = planExportLink("http://x///", { kind: "share", token: "t" });
    expect(plan.ok && plan.url).toBe("http://x/?s=t&export=1");
  });
});

describe("P-06 导出静帧链接", () => {
  it("有活令牌：走 ?s= 并带 still=1", () => {
    expect(planStillLink("http://localhost:5174/", { kind: "share", token: "abc-_9" })).toEqual({
      ok: true,
      url: "http://localhost:5174/?s=abc-_9&still=1",
    });
  });

  it("没有令牌：退回 ?doc=，同样带 still=1", () => {
    expect(planStillLink("http://x/", { kind: "local", docParam: "eyJhIjoxfQ" })).toEqual({
      ok: true,
      url: "http://x/?doc=eyJhIjoxfQ&still=1",
    });
  });

  it("超长快照与空值照样拒绝：静帧也不许生成一条注定打不开的链接", () => {
    const tooBig = planStillLink("http://x", {
      kind: "local",
      docParam: "a".repeat(LOCAL_DOC_PARAM_MAX + 1),
    });
    expect(tooBig.ok).toBe(false);
    expect(tooBig.ok ? "" : tooBig.reason).toContain("先分享再导出");
    expect(planStillLink("http://x", { kind: "share", token: " " }).ok).toBe(false);
    expect(planStillLink("http://x", { kind: "local", docParam: "" }).ok).toBe(false);
  });

  it("两个参数不会串：视频是 export=1、静帧是 still=1", () => {
    const video = planExportLink("http://x", { kind: "share", token: "t" });
    const still = planStillLink("http://x", { kind: "share", token: "t" });
    expect(video.ok && video.url).toBe("http://x/?s=t&export=1");
    expect(still.ok && still.url).toBe("http://x/?s=t&still=1");
  });
});
