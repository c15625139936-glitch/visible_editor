/**
 * 读入修补（X14-a）：把「旧/坏 payload」修到能过 `DocSchema`，修不动就抛。
 *
 * 与 `migrateToCurrent` 的分工：迁移管**版本号升级**，本模块管**同一版本内的形态偏差**。
 * 两者现在同口径——`migrateToCurrent` 直接委托给本模块，不维护两套判断。
 *
 * 三条铁律：
 * 1. **只修有 schema 依据的东西**。`null` 删键是为了让 `.default()` 生效（zod 的 default
 *    只认「键缺失」）；`element.ts` / `scene.ts` / `doc.ts` / `common.ts` 里没有任何
 *    `.nullable()`，所以「对象键上的 null = 这一项没有值」是成立的读侧口径。必填字段缺失
 *    **不补**——`transform` / `timing` / `fontSize` 没有默认声明，替它编一个值等于把创作
 *    决定伪装成数据修复（这类照旧抛）。
 * 2. **未知键由 zod 自己点名**。`unrecognized_keys` 的 issue 里带 `keys`，照它删，不另写
 *    一份 schema 镜像（镜像一定会在下次改 schema 时漂移）。
 * 3. **可审计**。每次修补都进 `notes`；静默修补比不修更危险。
 */
import { SCHEMA_VERSION } from "./constants";
import { DocSchema, type Doc } from "./doc";
import { UnsupportedVersionError } from "./migrate";

export interface CoerceResult {
  readonly doc: Doc;
  /** 每条修补一行，形如 `删 null 让默认值生效：canvas.fps` */
  readonly notes: readonly string[];
}

/** 修补轮次上限：删掉一批未知键可能暴露下一批（嵌套极深时），三轮足够且防死循环 */
const MAX_REPAIR_PASSES = 3;

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 结构化预扫：删掉所有对象键上的 `null`（数组元素保留，避免下标位移）。
 *
 * 不依赖 zod issue 的具体字段名（`code` / `received` 在不同小版本会变），
 * 因为 `null` 的语义判断不需要 schema 参与：本仓 schema 无 `.nullable()`。
 */
function dropNulls(node: unknown, path: readonly string[], notes: string[]): void {
  if (Array.isArray(node)) {
    node.forEach((item, index) => {
      dropNulls(item, [...path, String(index)], notes);
    });
    return;
  }
  if (!isRecord(node)) return;
  for (const key of Object.keys(node)) {
    const value = node[key];
    if (value === null) {
      delete node[key];
      notes.push(`删 null 让默认值生效：${[...path, key].join(".")}`);
      continue;
    }
    dropNulls(value, [...path, key], notes);
  }
}

/** zod issue 的最小子集；只用到 `code` / `path` / `keys` 三个字段 */
interface RawIssue {
  readonly code?: string;
  readonly path?: readonly (string | number | symbol)[];
  readonly keys?: readonly string[];
}

/** 删掉某个对象键；路径中间不存在、末段不是字符串键一律跳过（不删数组下标） */
function dropKey(root: JsonRecord, path: readonly (string | number)[], notes: string[]): boolean {
  let node: unknown = root;
  for (const step of path.slice(0, -1)) {
    node = Array.isArray(node) ? node[Number(step)] : isRecord(node) ? node[String(step)] : undefined;
    if (node === undefined || node === null) return false;
  }
  const last = path[path.length - 1];
  if (typeof last !== "string") return false;
  if (!isRecord(node) || !(last in node)) return false;
  delete node[last];
  notes.push(`丢未知键：${path.map(String).join(".")}`);
  return true;
}

function repairUnknownKeys(
  root: JsonRecord,
  issues: readonly RawIssue[],
  notes: string[],
): boolean {
  let applied = false;
  for (const issue of issues) {
    if (issue.code !== "unrecognized_keys" || issue.keys === undefined) continue;
    const base = (issue.path ?? []).filter(
      (step): step is string | number => typeof step === "string" || typeof step === "number",
    );
    for (const key of issue.keys) {
      if (dropKey(root, [...base, key], notes)) applied = true;
    }
  }
  return applied;
}

/**
 * 把未知 JSON 修到能过 spec。修到就返回（含 notes），修不动抛 zod 的原始错误（不吞细节）。
 * 入参不会被修改（先 `structuredClone`）。
 */
export function coerceDoc(input: unknown): CoerceResult {
  if (!isRecord(input)) throw new Error("文档必须是对象");
  const notes: string[] = [];
  const working: JsonRecord = structuredClone(input);

  const version = working["version"];
  if (version === undefined) {
    working["version"] = SCHEMA_VERSION;
    notes.push("补 version：缺失，按当前版本处理");
  } else if (version !== SCHEMA_VERSION) {
    if (typeof version === "number") throw new UnsupportedVersionError(version);
    throw new Error(`文档 version 不是数字：${String(version)}`);
  }

  dropNulls(working, [], notes);

  for (let pass = 0; pass < MAX_REPAIR_PASSES; pass += 1) {
    const attempt = DocSchema.safeParse(working);
    if (attempt.success) return { doc: attempt.data, notes };
    if (!repairUnknownKeys(working, attempt.error.issues as unknown as readonly RawIssue[], notes)) {
      throw attempt.error;
    }
  }
  return { doc: DocSchema.parse(working), notes };
}
