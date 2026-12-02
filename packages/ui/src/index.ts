/**
 * @repo/ui 对外入口（T08 原子层一期）。
 *
 * 只导出五个原语与它们的 props 类型。刻意不导出的东西：
 * - `cn()`：内部类名拼接，一旦成为公共 API，换实现就是 breaking change。
 * - `controlClass` / `fieldStyle` / `resolveSize`：base.ts 的共享细节。
 *   宿主若要复用外观，走类名（`ui-input` 等）覆盖，不要 import 内部函数。
 * - `parseNumberInput`：NumberInput 的内部映射，"空串 → null" 的口径由组件保证，
 *   单独暴露出去等于邀请调用方自己拼第二份数字解析。
 *
 * 依赖纪律：本包零 workspace 依赖，不 import editor-core / editor-ui / renderer / data，
 * 也不 import @repo/schema（01 第 3 节：ui 不含业务逻辑，不吃文档语义类型）。
 */
export { Input, type InputProps } from "./components/input";
export { NumberInput, type NumberInputProps } from "./components/number-input";
export { Select, type SelectOption, type SelectProps } from "./components/select";
export { Switch, type SwitchProps } from "./components/switch";
export { Textarea, type TextareaProps } from "./components/textarea";
export type { UiSize, UiStateProps } from "./components/base";
