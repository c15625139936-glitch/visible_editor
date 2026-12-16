/**
 * 回收站面板形状（Node / renderToStaticMarkup）。与 version-history.test.tsx 同口径：
 * 这里只钉「渲染成什么样」，点击与真实恢复归 apps/editor 的 jsdom 用例。
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TrashPanelItem } from "./trash-panel.tsx";
import { TrashPanel, formatTrashRemaining } from "./trash-panel.tsx";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_700_000_000_000;
const RETENTION = 7 * DAY;

const items: readonly TrashPanelItem[] = [
  { projectId: "p1", name: "旧作品一", deletedAtMs: NOW - DAY },
  { projectId: "p2", name: "旧作品二", deletedAtMs: NOW - 6 * DAY },
];

function render(overrides: Partial<Parameters<typeof TrashPanel>[0]> = {}): string {
  return renderToStaticMarkup(
    TrashPanel({
      items,
      nowMs: NOW,
      retentionMs: RETENTION,
      onRestore: () => {},
      onClose: () => {},
      ...overrides,
    }),
  );
}

describe("TrashPanel", () => {
  it("每行带 data-project-id / data-deleted-at 与原值，名称渲染在行内", () => {
    const markup = render();
    expect((markup.match(/data-role="trash-row"/g) ?? []).length).toBe(2);
    expect(markup).toContain('data-project-id="p1"');
    expect(markup).toContain(`data-deleted-at="${NOW - DAY}"`);
    expect(markup).toContain("旧作品一");
    expect(markup).toContain('data-role="trash-retention-note"');
    expect(markup).toContain("删除后保留 7 天");
  });

  it("剩余天数：删了 1 天剩 6 天，删满 7 天是已到期", () => {
    expect(formatTrashRemaining(NOW - DAY, NOW, RETENTION)).toBe("还剩 6 天");
    expect(formatTrashRemaining(NOW - 3 * DAY, NOW, RETENTION)).toBe("还剩 4 天");
    expect(formatTrashRemaining(NOW - 7 * DAY, NOW, RETENTION)).toBe("已到期，等待清理");
  });

  it("busy：每个恢复按钮都被禁用（连点不能产生两次恢复）", () => {
    const markup = render({ busy: true });
    expect((markup.match(/disabled=""/g) ?? []).length).toBe(2);
    expect((markup.match(/data-role="trash-restore"/g) ?? []).length).toBe(2);
  });

  it("空清单两态文案", () => {
    expect(render({ items: [], busy: true })).toContain("正在读取回收站…");
    expect(render({ items: [] })).toContain("回收站是空的");
  });

  it("error 只在其有值时渲染", () => {
    expect(render()).not.toContain('data-role="trash-error"');
    expect(render({ error: "网断了" })).toContain('data-role="trash-error"');
    expect(render({ error: "网断了" })).toContain("网断了");
  });
});
