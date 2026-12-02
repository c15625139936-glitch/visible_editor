/**
 * createElement 工厂（02 第 5.3 节）。
 *
 * 唯一新建元素入口：id 由调用方（命令层 / 测试）注入或自动生成，
 * 其余全部来自 spec.createDefault() 与 patch 的合并，保证与 schema 一致。
 * 合并结果必须过 Element.safeParse——spec 写漏字段在这里当场暴露，
 * 而不是等到画布渲染或保存时炸。
 *
 * 依赖说明：本文件 runtime import @repo/schema 的 Element（zod schema 本体），
 * 这是任务要求（"合并后必须通过 Element.safeParse"）；约束的是不直接
 * import "zod" 包本身，schema 是本包 dependencies 里的合法运行时依赖。
 */
import { Element } from "@repo/schema";
import { getElementSpec, listElementSpecs } from "./registry";

/** 一层可选化：transform / style / stroke 这类嵌套对象允许只给部分键 */
type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};

/** createElement 的补丁形状：允许覆盖除 id / type 外的任意字段，嵌套对象可半覆盖 */
export type ElementPatch<T extends Element> = Omit<DeepPartial<T>, "id" | "type">;

export interface CreateElementOptions {
  /**
   * 注入确定性 id（测试、导入还原、批量生成场景）。
   * 缺省用 crypto.randomUUID()——浏览器侧要求安全上下文，宿主不满足时务必注入。
   */
  id?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 浅合并，但对两侧都是对象的键再合并一层（transform / style / stroke） */
function mergeOneLevel(
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const key of Object.keys(patch)) {
    const patchValue = patch[key];
    const baseValue = out[key];
    if (isRecord(baseValue) && isRecord(patchValue)) {
      out[key] = { ...baseValue, ...patchValue };
    } else {
      out[key] = patchValue;
    }
  }
  return out;
}

/**
 * 按类型新建元素：spec 默认实例 + 深一层合并 patch，注入 id 后过 schema 校验。
 * 未知 type 抛错，错误信息列出当前已注册的全部可用 type。
 */
export function createElement<T extends Element["type"]>(
  type: T,
  patch?: ElementPatch<Extract<Element, { type: T }>>,
  options?: CreateElementOptions,
): Extract<Element, { type: T }> {
  const spec = getElementSpec(type);
  if (!spec) {
    const available = listElementSpecs()
      .map((s) => s.type)
      .join(", ");
    throw new Error(`未知元素类型 "${type}"，可用类型：[${available}]`);
  }

  const base = spec.createDefault() as unknown as Record<string, unknown>;
  const merged = patch
    ? mergeOneLevel(base, patch as unknown as Record<string, unknown>)
    : { ...base };
  merged.id = options?.id ?? crypto.randomUUID();

  const result = Element.safeParse(merged);
  if (!result.success) {
    const paths = result.error.issues
      .map((issue) => issue.path.join("."))
      .join(", ");
    throw new Error(
      `元素 ${type} 的默认实例 + patch 未通过 schema 校验，失败路径：${paths || result.error.message}`,
    );
  }
  return result.data as Extract<Element, { type: T }>;
}
