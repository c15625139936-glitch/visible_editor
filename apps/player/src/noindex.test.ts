// @vitest-environment jsdom
/**
 * 公开页的收录口径（`T61 = P-04`）。
 *
 * 这里只钉"写了什么、写了几次"：noindex 只能挡住愿意执行 JS 的爬虫，
 * 这条限制写在 `noindex.ts` 注释里，不能在测试里假装它挡得住所有抓取。
 */
import { describe, expect, it } from "vitest";
import { applyRobotsMeta, robotsDirective } from "./noindex.ts";

function freshDoc(): Document {
  const doc = document.implementation.createHTMLDocument("t");
  return doc;
}

describe("robotsDirective", () => {
  it("public 才加 noindex,nofollow；link 什么都不加", () => {
    expect(robotsDirective("public")).toBe("noindex,nofollow");
    expect(robotsDirective("link")).toBeNull();
  });
});

describe("applyRobotsMeta", () => {
  it("public：head 里出现一条 robots=noindex,nofollow", () => {
    const doc = freshDoc();
    applyRobotsMeta("public", doc);
    const metas = doc.head.querySelectorAll('meta[name="robots"]');
    expect(metas.length).toBe(1);
    expect(metas[0]!.getAttribute("content")).toBe("noindex,nofollow");
  });

  it("幂等：调两次仍然只有一条（HMR/换 slug 重跑不该堆 meta）", () => {
    const doc = freshDoc();
    applyRobotsMeta("public", doc);
    applyRobotsMeta("public", doc);
    expect(doc.head.querySelectorAll('meta[name="robots"]').length).toBe(1);
  });

  it("link 档不写 meta：私域链接靠可撤回 + TTL，不靠 noindex", () => {
    const doc = freshDoc();
    applyRobotsMeta("link", doc);
    expect(doc.head.querySelector('meta[name="robots"]')).toBeNull();
  });
});
