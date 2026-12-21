/**
 * `P-07` 工程文件格式（纯函数，无 DOM）。
 *
 * 这里的用例全在回答"用户选错文件时会看到什么"：每一种失败都必须有一句能照做的中文，
 * 且**一个字段都不许写进文档**（半新半旧的文档比导入失败难收拾得多）。
 */
import { describe, expect, it } from "vitest";
import { INITIAL_DOC } from "./fixture.ts";
import {
  PROJECT_FILE_KIND,
  PROJECT_FILE_VERSION,
  buildProjectFile,
  parseProjectFile,
  projectFileName,
  projectFileStem,
  projectFileStamp,
  serializeProjectFile,
} from "./project-file.ts";

const NOW = new Date(2026, 11, 21, 20, 17).getTime();

function fileText(doc: unknown, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ kind: PROJECT_FILE_KIND, schemaVersion: 1, exportedAt: "", doc, ...extra });
}

describe("P-07 工程文件：写出来", () => {
  it("文件头三件：kind 固定 ve.project、schemaVersion=1、exportedAt 是 ISO 时刻", () => {
    const file = buildProjectFile(INITIAL_DOC, NOW);
    expect(file.kind).toBe("ve.project");
    expect(file.schemaVersion).toBe(PROJECT_FILE_VERSION);
    expect(file.exportedAt).toBe(new Date(NOW).toISOString());
    expect(file.doc).toBe(INITIAL_DOC);
  });

  it("序列化是缩进 2 空格 + 结尾换行（要进 git，diff 可读比体积重要）", () => {
    const text = serializeProjectFile(buildProjectFile(INITIAL_DOC, NOW));
    expect(text.endsWith("}\n")).toBe(true);
    expect(text).toContain('\n  "kind": "ve.project"');
  });

  it("文件名：非法字符与空白压成 -，标题为空时落到「未命名」", () => {
    expect(projectFileStem('a/b:c*d?e"f<g>h|i')).toBe("a-b-c-d-e-f-g-h-i");
    expect(projectFileStem("  我的 作品  ")).toBe("我的-作品");
    expect(projectFileStem("///")).toBe("未命名");
    expect(projectFileStem("x".repeat(60)).length).toBe(40);
  });

  it("时间戳用本地时间 YYYYMMDD-HHmm（文件名是给人看的，不写 UTC）", () => {
    expect(projectFileStamp(NOW)).toBe("20261221-2017");
    expect(projectFileName("示例演示", NOW)).toBe("project-示例演示-20261221-2017.json");
  });
});

describe("P-07 工程文件：读回来", () => {
  it("往返：序列化再解析，doc 原样（含场景与元素）", () => {
    const text = serializeProjectFile(buildProjectFile(INITIAL_DOC, NOW));
    const parsed = parseProjectFile(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.file.doc).toEqual(INITIAL_DOC);
    expect(parsed.file.schemaVersion).toBe(1);
  });

  it("空文件：说「文件是空的」，不说 JSON 语法错", () => {
    const parsed = parseProjectFile("   \n ");
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? "" : parsed.reason).toBe("文件是空的");
  });

  it("不是 JSON：把解析器的原话带上（截断 160 字），用户能对上自己选的文件", () => {
    const parsed = parseProjectFile("not json at all");
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? "" : parsed.reason).toContain("不是合法的 JSON");
  });

  it("是 JSON 但不是工程文件：指认缺 kind，而不是笼统说「格式错误」", () => {
    const parsed = parseProjectFile(JSON.stringify({ hello: "world" }));
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? "" : parsed.reason).toContain('缺少 "kind": "ve.project"');
  });

  it("顶层是数组：单独一句话，因为这是「导入播放页链接/别的东西」最常见形态", () => {
    const parsed = parseProjectFile("[]");
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? "" : parsed.reason).toBe("不是工程文件：顶层应该是一个对象");
  });

  it("版本比当前新：拒绝并说清 v2 > v1，不做猜测式降级", () => {
    const parsed = parseProjectFile(fileText(INITIAL_DOC, { schemaVersion: 2 }));
    expect(parsed.ok).toBe(false);
    const reason = parsed.ok ? "" : parsed.reason;
    expect(reason).toContain("v2");
    expect(reason).toContain("不做猜测式降级");
  });

  it("schemaVersion 缺失 / 0 / 字符串：一律当坏文件", () => {
    for (const bad of [undefined, 0, "1"]) {
      const text = JSON.stringify({ kind: PROJECT_FILE_KIND, schemaVersion: bad, doc: INITIAL_DOC });
      const parsed = parseProjectFile(text);
      expect(parsed.ok).toBe(false);
      expect(parsed.ok ? "" : parsed.reason).toContain("schemaVersion");
    }
  });

  it("doc 缺失：指到字段名", () => {
    const parsed = parseProjectFile(JSON.stringify({ kind: PROJECT_FILE_KIND, schemaVersion: 1 }));
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? "" : parsed.reason).toBe("工程文件里没有 doc 字段");
  });

  it("doc 结构不合法：报出第一条 issue 的路径（不是一句「校验失败」）", () => {
    const broken = { ...INITIAL_DOC, scenes: [] };
    const parsed = parseProjectFile(fileText(broken));
    expect(parsed.ok).toBe(false);
    const reason = parsed.ok ? "" : parsed.reason;
    expect(reason).toContain("文档结构不合法");
    expect(reason).toContain("scenes");
  });
});
