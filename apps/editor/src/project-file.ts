/**
 * `P-07` 导出工程：可再导入的 JSON 工程文件。
 *
 * 三条口径（PRD「导出可再导入的 JSON 工程文件，用于备份与跨账号迁移」）：
 *
 * 1. **单文件、纯 JSON、人能读**：不压缩、不 base64 内嵌素材。备份、回滚、跨机复现
 *    bug、把作品丢进 git 存版本——这四件事都在这一步解决。素材（图片/音频）仍以
 *    URL 引用，**跨账号导入后素材会断**，这是本刀明确不解决的（打包素材是另一刀：
 *    要写 zip 读写 + 导入时重新上传 + 失败回滚，两种失败模式混在一起排查成本翻倍）。
 * 2. **版本只往新走，不往回猜**：`schemaVersion` 比当前编辑器新时**直接拒绝**。
 *    "尽力解析一个未来格式"的失败方式是静默丢字段——用户以为导入成功，改完再保存，
 *    原文件里的东西就永久没了。宁可说"这份文件比编辑器新"。
 * 3. **校验只有一个入口**：进文档前必须过 `safeParseDoc`，与远端加载、版本回滚同一套
 *    规则。这里不再手写"有没有 scenes""canvas 是不是数字"。
 */
import { safeParseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";

/** 文件头标记：用来区分"这是工程文件"和"这是一份随手存的 JSON" */
export const PROJECT_FILE_KIND = "ve.project";
/** 当前能写、也能读的最高版本。读到更高的版本一律拒绝（见文件头口径 2） */
export const PROJECT_FILE_VERSION = 1;

export interface ProjectFile {
  readonly kind: typeof PROJECT_FILE_KIND;
  readonly schemaVersion: number;
  /** ISO 时间串，只用于人看与排查；导入不依赖它 */
  readonly exportedAt: string;
  readonly doc: Doc;
}

export type ProjectFileParse =
  | { readonly ok: true; readonly file: ProjectFile }
  | { readonly ok: false; readonly reason: string };

export function buildProjectFile(doc: Doc, nowMs: number): ProjectFile {
  return {
    kind: PROJECT_FILE_KIND,
    schemaVersion: PROJECT_FILE_VERSION,
    exportedAt: new Date(nowMs).toISOString(),
    doc,
  };
}

/** 缩进 2 空格 + 结尾换行：要进 git 的东西，diff 可读比体积重要 */
export function serializeProjectFile(file: ProjectFile): string {
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** 标题里这些字符在文件系统、下载头、URL 里都可能出事，统一压成 `-` */
const ILLEGAL_IN_NAME = /[\\/:*?"<>|\u0000-\u001f]+/g;
const NAME_MAX = 40;

export function projectFileStem(title: string): string {
  const cleaned = title
    .replace(ILLEGAL_IN_NAME, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, NAME_MAX)
    .replace(/^-|-$/g, "");
  return cleaned === "" ? "未命名" : cleaned;
}

/**
 * 本地时间戳 `YYYYMMDD-HHmm`。
 *
 * 用本地时间不是疏忽：文件名是给人看的，备份文件列表里出现 UTC 时间会让人以为
 * "这是 8 小时前的文件"。测试用 `new Date(2026, 11, 21, 20, 17)` 构造，
 * 与运行时区无关。
 */
export function projectFileStamp(nowMs: number): string {
  const d = new Date(nowMs);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${String(d.getFullYear())}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

/** `project-<标题>-<YYYYMMDD-HHmm>.json` */
export function projectFileName(title: string, nowMs: number): string {
  return `project-${projectFileStem(title)}-${projectFileStamp(nowMs)}.json`;
}

function issueText(doc: unknown): string {
  const parsed = safeParseDoc(doc);
  if (parsed.success) return "";
  const issue = parsed.error.issues[0];
  if (issue === undefined) return "结构不合法";
  const path = issue.path.length === 0 ? "（根）" : issue.path.join(".");
  return `${path}：${issue.message}`;
}

/** 给外部（工程包导入）复用的结构校验：返回空串表示合法，否则是"路径：原因" */
export function docIssue(doc: unknown): string {
  return issueText(doc);
}

/**
 * 解析一份工程文件。**所有**失败都给一句能照做的中文，不抛异常：
 * 这条路径的失败是常态（选错文件、拖进来一段 JSON），调用方只负责把 `reason` 显示出来。
 */
export function parseProjectFile(text: string): ProjectFileParse {
  if (text.trim() === "") return { ok: false, reason: "文件是空的" };

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: `不是合法的 JSON：${message.slice(0, 160)}` };
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "不是工程文件：顶层应该是一个对象" };
  }

  const candidate = raw as Record<string, unknown>;
  if (candidate["kind"] !== PROJECT_FILE_KIND) {
    return {
      ok: false,
      reason: `不是工程文件：缺少 "kind": "${PROJECT_FILE_KIND}"（导入的是别的 JSON？）`,
    };
  }

  const version = candidate["schemaVersion"];
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    return { ok: false, reason: "工程文件里的 schemaVersion 缺失或不合法" };
  }
  if (version > PROJECT_FILE_VERSION) {
    return {
      ok: false,
      reason: `这份工程文件是 v${String(version)}，当前编辑器只认到 v${String(PROJECT_FILE_VERSION)}：请更新编辑器后再导入（不做猜测式降级）`,
    };
  }

  const doc = candidate["doc"];
  if (doc === undefined || doc === null) {
    return { ok: false, reason: "工程文件里没有 doc 字段" };
  }
  const invalid = issueText(doc);
  if (invalid !== "") {
    return { ok: false, reason: `工程文件里的文档结构不合法：${invalid}` };
  }

  return {
    ok: true,
    file: {
      kind: PROJECT_FILE_KIND,
      schemaVersion: version,
      exportedAt: typeof candidate["exportedAt"] === "string" ? candidate["exportedAt"] : "",
      doc: doc as Doc,
    },
  };
}
