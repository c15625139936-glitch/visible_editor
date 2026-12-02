/**
 * 元素规格注册表（对应 02 第 5.3 节）。
 *
 * 决策记录：
 * - `defineElementSpec` 在此处**同时**完成"注册 + 返回"，与文档草案里 define/register
 *   分开的写法有意不同——理由是 X03 起每个 spec 文件都会 import 本模块，
 *   两步拆开会带来"写了 spec 但忘了 register"的静默漏洞，让重复注册直接抛错更安全。
 * - `getElementSpec` 对未知 type 返回 undefined 而非抛错，让 renderer 可以走兜底占位分支
 *   （见 30 号规则"未知元素类型必须有兜底占位"）。
 * - 不做惰性注册：惰性注册会让"插入菜单少了一项"取决于谁先被 import，极难排查。
 */
import type { Element } from "@repo/schema";
import type { ElementSpec } from "./types";

const specs = new Map<string, ElementSpec>();

// X04：显式 Collator("zh")，不依赖运行环境默认 locale；
// 模块级实例化一次，避免排序时反复构造。
const zhCollator = new Intl.Collator("zh");

/**
 * 声明并注册一份规格。同一 `type` 重复注册直接抛错——宁可启动失败，
 * 也不要静默覆盖导致面板与画布读到不同的 spec。
 */
export function defineElementSpec<T extends Element>(
  spec: ElementSpec<T>,
): ElementSpec<T> {
  if (specs.has(spec.type)) {
    throw new Error(`元素规格重复注册：${spec.type}`);
  }
  // 此处把 ElementSpec<T> 塑回 ElementSpec<Element>：T 是 type 变量时，
  // TypeScript 无法自行证明 distribute 后的 WithoutId<T> 能归入 WithoutId<Element>，
  // 但 Map 仅作内部存储，读取时统一以 ElementSpec<Element> 暴露。
  specs.set(spec.type, spec as unknown as ElementSpec);
  return spec;
}

/** 按 type 取回规格；未注册返回 undefined，由调用方决定是走兜底还是抛错。 */
export function getElementSpec(type: string): ElementSpec | undefined {
  return specs.get(type);
}

/** 列出全部规格，按中文标签以 zh 拼音排序，供插入菜单直接使用。 */
export function listElementSpecs(): readonly ElementSpec[] {
  return [...specs.values()].sort((a, b) => zhCollator.compare(a.label, b.label));
}

/**
 * @internal 清空注册表，仅供测试用例隔离模块级状态；生产代码不得调用。
 */
export function clearElementSpecs(): void {
  specs.clear();
}
