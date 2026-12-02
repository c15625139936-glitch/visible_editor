#!/usr/bin/env python3
"""飞书文档 XML -> Markdown 转换器（仅供 docs/项目管理 内部同步使用）。

用法：python3 xml2md.py <input.xml> <output.md> [--assets <assets_dir>]

支持的标签：title / h1-h9 / p / b / code / a / br / ul / ol / li / checkbox /
表 table(thead/tbody/tr/th/tdcolgroup) / pre / callout / html5-block。
飞书的自动编号（seq="auto"）不写入 Markdown，章节层级由 h1 -> "## " 映射承担。
"""
import os
import sys
import re
import shutil
import xml.etree.ElementTree as ET


def inline(el):
    parts = [el.text or ""]
    for child in el:
        tag = child.tag
        inner = inline(child)
        if tag in ("b", "strong"):
            parts.append(f"**{inner.strip()}**" if inner.strip() else "")
        elif tag == "code":
            parts.append(f"`{inner}`")
        elif tag == "a":
            href = child.get("href") or ""
            parts.append(f"[{inner}]({href})")
        elif tag == "br":
            parts.append("\n")
        elif tag in ("i", "em"):
            parts.append(f"*{inner}*")
        else:
            parts.append(inner)
        parts.append(child.tail or "")
    return "".join(parts)


def cell(el):
    t = inline(el).strip()
    t = re.sub(r"\n+", "<br>", t)
    return t.replace("|", r"\|")


def cell_text(el):
    """单元格内的纯文本（用于 checkbox 等）。"""
    return re.sub(r"\s+", " ", inline(el)).strip()


def block(el, out, assets, prefix):
    tag = el.tag

    if tag == "title":
        out.append("# " + inline(el).strip())
        return

    m = re.match(r"h([1-9])$", tag)
    if m:
        level = int(m.group(1)) + 1  # 飞书 h1 是章节，正文里对应 ##
        out.append("#" * min(level, 6) + " " + inline(el).strip())
        return

    if tag == "p":
        t = inline(el).strip()
        if t:
            out.append(t)
        return

    if tag in ("ul", "ol"):
        ordered = tag == "ol"
        n = 1
        lines = []
        for li in el:
            if li.tag != "li":
                continue
            cb = li.find("checkbox")
            if cb is not None:
                done = (cb.get("done") or "false").lower() == "true"
                lines.append(("- [x] " if done else "- [ ] ") + cell_text(cb))
                continue
            body = inline(li).strip()
            body = re.sub(r"\n+", "\n  ", body)
            bullet = f"{n}. " if ordered else "- "
            lines.append(bullet + body)
            n += 1
        out.append("\n".join(lines))
        return

    if tag == "table":
        rows = []
        head = None
        for tr in el.iter("tr"):
            cells = [cell(c) for c in tr]
            if tr.find("th") is not None:
                head = cells
            else:
                rows.append(cells)
        ncol = max([len(head or [])] + [len(r) for r in rows]) or 1
        if head is None:
            head = [""] * ncol
        head += [""] * (ncol - len(head))
        lines = ["| " + " | ".join(head) + " |",
                 "|" + "|".join([" --- "] * ncol) + "|"]
        for r in rows:
            r += [""] * (ncol - len(r))
            lines.append("| " + " | ".join(r) + " |")
        out.append("\n".join(lines))
        return

    if tag == "pre":
        code = el.find("code")
        body = (code.text if code is not None else el.text) or ""
        lang = el.get("lang", "")
        cap = el.get("caption")
        if cap:
            out.append(f"*{cap}*")
        out.append(f"```{lang}\n{body.rstrip()}\n```")
        return

    if tag == "callout":
        txt = inline(el).strip()
        emoji = el.get("emoji", "")
        lines = ["> " + ln for ln in (emoji + " " + txt).strip().split("\n")]
        out.append("\n".join(lines))
        return

    if tag == "html5-block":
        path = el.get("path") or ""
        src = path.lstrip("@")
        if src and os.path.exists(src):
            name = f"{prefix}-{os.path.basename(src)}"
            shutil.copy(src, os.path.join(assets, name))
            out.append(
                f"> 📊 **图示**：本处原为一张可视化示意图，源文件见 "
                f"[`assets/{name}`](assets/{name})（可直接用浏览器打开；"
                f"在线文档中为渲染后的图像）。"
            )
        else:
            out.append("> 📊 **图示**：此处有一张示意图，源文件未随仓库保存。")
        return

    # 其它未知标签：递归处理子块
    for child in el:
        block(child, out, assets, prefix)


def convert(src, dst, assets):
    text = open(src, encoding="utf-8").read()
    root = ET.fromstring("<root>" + text + "</root>")
    out = []
    prefix = os.path.splitext(os.path.basename(dst))[0]
    for child in root:
        block(child, out, assets, prefix)
    md = "\n\n".join(x.rstrip() for x in out if x.strip()) + "\n"
    md = re.sub(r"\n{3,}", "\n\n", md)
    open(dst, "w", encoding="utf-8").write(md)
    print(f"{src} -> {dst} ({len(md)} chars)")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    here = os.path.dirname(os.path.abspath(__file__))
    assets = os.path.join(here, "..", "assets")
    os.makedirs(assets, exist_ok=True)
    convert(sys.argv[1], sys.argv[2], os.path.abspath(assets))
