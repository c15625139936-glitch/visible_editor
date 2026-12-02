/**
 * 字段路径读写（02 第 7 节）。
 *
 * 放 element-spec 而不是 editor-ui：面板与 editor-core 命令层共用同一份读写，
 * 避免"面板改一半、命令改另一半"的漂移。
 *
 * 契约：
 * - path 为点分两层路径（"transform.x" / "stroke.width"），不支持数组下标。
 * - get 未命中返回 undefined，不抛错——面板渲染时大量探测 when 条件。
 * - set 以该元素 spec.fields 登记的 key 为合法集，非法 path 抛错并列出全部合法 key。
 * - set 必须结构共享：返回新对象，只复制路径经过的分支，未触及分支引用不变，
 *   否则撤销栈拿不到稳定的前后快照（02 第 7 节验收原文）。
 */
import type { Element } from "@repo/schema";
import { getElementSpec } from "./registry";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 沿点分路径读取；中途遇到非对象即返回 undefined，不抛错。 */
export function getFieldValue(element: Element, path: string): unknown {
  let current: unknown = element;
  for (const segment of path.split(".")) {
    if (!isRecord(current)) return undefined;
    current = current[segment];
  }
  return current;
}

/**
 * 沿点分路径写入，返回新元素；中间对象缺失时补空对象（stroke 这类可选分支）。
 * path 不在 spec.fields 的 key 集合内即抛错。
 */
export function setFieldValue<T extends Element>(
  element: T,
  path: string,
  value: unknown,
): T {
  const spec = getElementSpec(element.type);
  if (!spec) {
    throw new Error(`无法写回字段：元素类型 "${element.type}" 未注册规格`);
  }
  const legalKeys = spec.fields.map((field) => field.key);
  if (path.includes("[") || path.includes("]") || !legalKeys.includes(path)) {
    throw new Error(
      `非法字段路径 "${path}"。${element.type} 的合法 key：${legalKeys.join(", ")}`,
    );
  }
  return setIn(element, path.split("."), value);
}

function setIn<T>(node: T, segments: readonly string[], value: unknown): T {
  const record = node as unknown as Record<string, unknown>;
  const head = segments[0];
  if (head === undefined) {
    return value as unknown as T;
  }
  const rest = segments.slice(1);
  if (rest.length === 0) {
    return { ...record, [head]: value } as unknown as T;
  }
  const child = record[head];
  const nextChild: Record<string, unknown> = isRecord(child) ? child : {};
  return { ...record, [head]: setIn(nextChild, rest, value) } as unknown as T;
}
