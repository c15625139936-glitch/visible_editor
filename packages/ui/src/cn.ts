/**
 * 类名拼接（T08 约定 5）。
 *
 * 只为凑 `ui-x` + `ui-x--sm` 这种"基础类 + 状态后缀"的组合，
 * 所以**不引入 clsx / tailwind-merge**：本包不接 tailwind，也就没有
 * "同类名后者覆盖前者"要解决，合并逻辑反而是多余依赖。
 *
 * 模块内部用；index.ts 刻意不导出它——它是实现细节，
 * 一旦成为公共 API，换拼接库就成了 breaking change。
 */

/** 允许传假值：`cn("a", cond && "b")` 里 cond 为假时该项直接消失 */
export type ClassValue = string | false | null | undefined;

export function cn(...parts: readonly ClassValue[]): string {
  const kept: string[] = [];
  for (const part of parts) {
    if (typeof part === "string" && part.length > 0) kept.push(part);
  }
  return kept.join(" ");
}
