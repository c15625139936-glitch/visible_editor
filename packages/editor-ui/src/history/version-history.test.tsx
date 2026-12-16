/**
 * T41-b 面板用例（Node，不引 jsdom）：只钉「静态标记里能看到什么」。
 * 点击与真实回滚归 apps/editor 的 jsdom 用例；这里钉形状与禁用态。
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VersionHistory, type VersionHistoryProps } from "./version-history";

const ITEMS = [
  { version: 3, createdAtMs: 1_700_000_003_000 },
  { version: 2, createdAtMs: 1_700_000_002_000 },
  { version: 1, createdAtMs: 1_700_000_001_000 },
];

function render(overrides: Partial<VersionHistoryProps> = {}): string {
  const props: VersionHistoryProps = {
    items: ITEMS,
    currentVersion: 3,
    onRollback: () => undefined,
    onClose: () => undefined,
    ...overrides,
  };
  return renderToStaticMarkup(createElement(VersionHistory, props));
}

describe("VersionHistory", () => {
  it("三条都渲染，版本号与时间戳属性到位", () => {
    const markup = render();
    expect((markup.match(/data-role="version-row"/g) ?? []).length).toBe(ITEMS.length);
    for (const item of ITEMS) {
      expect(markup).toContain(`data-version="${item.version}"`);
      expect(markup).toContain(`data-created-at="${item.createdAtMs}"`);
    }
    expect(markup).toContain("当前 v3");
  });

  it("当前版本那一行标 data-current=true 且不给回滚按钮", () => {
    const markup = render();
    expect(markup).toContain('data-version="3" data-current="true"');
    // 两个非当前行各一个按钮，当前行没有 -> 合计 2 个，且没有指向 v3 的按钮
    expect((markup.match(/data-role="version-rollback"/g) ?? []).length).toBe(ITEMS.length - 1);
    expect(markup).not.toContain('data-rollback-version="3"');
  });

  it("busy 时回滚按钮全部 disabled", () => {
    const idle = render();
    const busy = render({ busy: true });
    const countOf = (markup: string): number => (markup.match(/disabled=""/g) ?? []).length;
    expect(countOf(idle)).toBe(0);
    expect(countOf(busy)).toBe(ITEMS.length - 1);
  });

  it("空清单显示提示文案；busy 时提示变成「正在读取历史…」", () => {
    expect(render({ items: [] })).toContain("还没有历史版本");
    expect(render({ items: [], busy: true })).toContain("正在读取历史…");
  });

  it("error 只在有值时出现", () => {
    expect(render()).not.toContain('data-role="version-history-error"');
    expect(render({ error: "文档已被其他会话修改" })).toContain("文档已被其他会话修改");
  });
});
