/**
 * T43-b 面板用例（Node，仓库不引 jsdom）。
 *
 * 只钉「静态标记里能看到什么」：六张卡、六套 id、名称与摘要、关闭按钮的有无。
 * 点击与像素都归 e2e —— `TemplateCard` 带 `useMemo`，不能像 `Inspector` 那样当普通函数调。
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TemplateGallery } from "./template-gallery";
import { TEMPLATES } from "./templates";

function render(withClose: boolean): string {
  return renderToStaticMarkup(
    withClose
      ? createElement(TemplateGallery, { onPick: () => undefined, onClose: () => undefined })
      : createElement(TemplateGallery, { onPick: () => undefined }),
  );
}

describe("TemplateGallery", () => {
  it("六张卡都在，模板 id / 名称 / 摘要全部出现在标记里", () => {
    const markup = render(false);
    expect((markup.match(/data-role="template-card"/g) ?? []).length).toBe(TEMPLATES.length);
    for (const template of TEMPLATES) {
      expect(markup).toContain(`data-template-id="${template.id}"`);
      expect(markup).toContain(template.name);
      expect(markup).toContain(template.summary);
    }
  });

  it("T43-c：卡片默认用静态图，六张都指向 /templates/<id>.png", () => {
    const markup = render(false);
    expect(markup).toContain('data-role="template-preview-image"');
    for (const template of TEMPLATES) {
      expect(markup).toContain(`src="/templates/${template.id}.png"`);
    }
    // 静态图不是唯一路径：回退分支仍在代码里，Node 静态渲染下只走 img 分支
    expect((markup.match(/data-role="template-preview"/g) ?? []).length).toBe(TEMPLATES.length);
  });

  it("不传 onClose 就没有关闭按钮，传了才有", () => {
    expect(render(false)).not.toContain('data-role="template-gallery-close"');
    expect(render(true)).toContain('data-role="template-gallery-close"');
  });
});
