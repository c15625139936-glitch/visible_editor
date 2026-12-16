/**
 * @repo/ui 对外入口（T08 原子层，T08-fix2 补齐 Color / Slider）。
 *
 * 只导出七个原语与它们的 props 类型。刻意不导出的东西：
 * - `cn()`：内部类名拼接，一旦成为公共 API，换实现就是 breaking change。
 * - `controlClass` / `fieldStyle` / `resolveSize` / `fontSizeToken`：base.ts 的共享细节。
 *   宿主若要复用外观，走类名（`ui-input` 等）覆盖，不要 import 内部函数。
 * - `parseNumberInput` / `isHexColor` / `toColorInputValue` / `onHexTextInput` /
 *   `alignToStep` / `commitEchoOnBlur`：
 *   组件内部的值映射。"空串 → null"、"非法 hex 不回调"、"失焦夹取 + 对齐 step"
 *   这些口径由组件保证，单独暴露等于邀请调用方自己拼第二份解析。
 *   （它们仍是模块级 `export`：用例要能在 Node 里直接断言这条口径，不必绕 DOM。）
 *
 * 依赖纪律：本包零 workspace 依赖，不 import editor-core / editor-ui / renderer / data，
 * 也不 import @repo/schema（01 第 3 节：ui 不含业务逻辑，不吃文档语义类型）。
 */
export { Color, type ColorProps } from "./components/color";
export { Input, type InputProps } from "./components/input";
export { NumberInput, type NumberInputProps } from "./components/number-input";
export { Select, type SelectOption, type SelectProps } from "./components/select";
export { Slider, type SliderProps } from "./components/slider";
export { Switch, type SwitchProps } from "./components/switch";
export { Textarea, type TextareaProps } from "./components/textarea";
export type { UiSize, UiStateProps } from "./components/base";
// T07-b：主题名与根节点映射不是「原语」，但换主题必须只有一处口径，所以随包导出——
// 宿主自己拼一份主题名列表，就会漏掉新加的那一套。
// `themeNames` / `defaultTheme` 走小驼峰：大写开头的导出在这套约定里等于「面板原语」，
// 会被 editor-ui 的反向守卫（panel-spec.test.ts 的 ^[A-Z] 过滤）判成「导出但无人绑定」。
export { applyTheme, defaultTheme, readTheme, themeAttributes, themeNames, type ThemeName } from "./theme";
