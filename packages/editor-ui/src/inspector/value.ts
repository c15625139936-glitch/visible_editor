/**
 * 面板的可见性推导与取值/回写（T20）。
 *
 * 本文件是面板的**非 React 那一半**：给定一份 `PanelSpec` 与一个 `element`，
 * 算出这一帧该渲染哪些组、每个控件的输入值是什么、用户改完后该回传什么。
 * 分成两个文件的原因与 T19 的 `drag-state.ts` 同一条：测试环境是 Node，
 * 没有真 DOM，"改 NumberInput 触发一次 onPatch"这种结论必须能在纯函数上数出来，
 * 组件只剩"把值塞进原语、把原语的回调转给宿主"这一层皮。
 *
 * 三条口径：
 * 1. **不写第二套路径解析**。点分路径的读取一律用 `@repo/element-spec` 的
 *    `getFieldValue`（X04 落的那对函数，命令层复用同一个）。这里再起一份
 *    `split(".")` 就是第三个真相源。
 * 2. **不做校验、不做夹取**。`constraints` 只用来告诉控件输入边界；
 *    值合不合法由宿主回写后经 schema 判定（20 号规则：zod 是唯一校验层）。
 *    本层连"空输入是不是该归零"都不决定——原语给什么就回传什么。
 * 3. **不吞异常**。`when` 抛错直接往上跑（spec 里是纯函数，抛错说明 spec 写错了），
 *    `slider` 缺 `min`/`max` 也当场抛，不猜一对默认区间。
 */
import { getFieldValue, type FieldGroup, type FieldOption } from "@repo/element-spec";
import type { Element } from "@repo/schema";
import type { PanelField, PanelSpec } from "./panel-spec";

/** 原语回调能给出的值。`null` 只来自 NumberInput 的空输入。 */
export type PatchValue = string | number | boolean | null;

/** 一次渲染用到的一个分组：与 `PanelGroup` 同形，但 `fields` 已经过 `when` 过滤。 */
export interface VisibleGroup {
  id: FieldGroup;
  label: string;
  fields: readonly PanelField[];
}

/**
 * 这个字段当前该不该出现。
 *
 * 没有 `when` 即恒显示；有就照它的返回值办。**不 try/catch**：`when` 是 spec 里的
 * 纯函数，抛错意味着 spec 写错了，吞掉之后面板会少一项而没有任何信号。
 */
export function isFieldVisible(field: PanelField, element: Element): boolean {
  const when = field.when;
  return when === undefined ? true : when(element);
}

/**
 * 按 `PanelSpec` 的组序（即 `GROUP_ORDER`）逐组过 `when`，整组被过滤则整组不产出。
 *
 * 组的**顺序**这里一次都不碰：`buildPanelSpec` 已经按 `GROUP_ORDER` 排好，
 * 再排一次就有第二个排序真相源。空组不产组头，与 `panel-spec.ts` 的
 * "空折叠区是噪音"同一条口径，只是那边走的是"没有字段"，这边走的是"字段全被过滤"。
 */
export function resolveGroups(panel: PanelSpec, element: Element): VisibleGroup[] {
  const groups: VisibleGroup[] = [];
  for (const group of panel.groups) {
    const fields = group.fields.filter((field) => isFieldVisible(field, element));
    if (fields.length === 0) continue;
    groups.push({ id: group.id, label: group.label, fields });
  }
  return groups;
}

/**
 * 控件的 DOM id。`htmlFor` 与控件的 `id` 用同一个串，
 * 前缀带元素 id，是为了同一份文档里多个元素的面板不会撞 id（宿主可以并排开两个面板）。
 */
export function controlId(elementId: string, key: string): string {
  return `${elementId}:${key}`;
}

/** 提示语的 id，供 `aria-describedby` 指过去。命名空间跟控件错开。 */
export function hintId(elementId: string, key: string): string {
  return `${elementId}:${key}:hint`;
}

/**
 * 文本类控件（text / textarea / color / asset 的降级 Input）的取值。
 * 非字符串（未设置的可选分支、脏数据）一律空串：`Input` 的文档要求"没有值传空串"，
 * 传 `undefined` 会让 React 把字段降级成非受控。
 */
export function textValue(field: PanelField, element: Element): string {
  const raw = getFieldValue(element, field.key);
  return typeof raw === "string" ? raw : "";
}

/** 数字控件的取值：无值即 `null`（`NumberInput` 据此渲染空输入框）。 */
export function numberValue(field: PanelField, element: Element): number | null {
  const raw = getFieldValue(element, field.key);
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

/**
 * 滑轨区间。`Slider` 的 `min` / `max` 是必填 props，缺了就是 spec 写错——
 * 这里抛错而不是兜一对 0–1：猜出来的区间会让用户把值拖到一个 schema 不接受的位置。
 * `step` 缺省按 1，与 `Slider` 自己的缺省一致，不算猜（它本来就有这个默认）。
 */
export function sliderRange(field: PanelField): { min: number; max: number; step: number } {
  const constraints = field.constraints;
  const min = constraints?.min;
  const max = constraints?.max;
  if (typeof min !== "number" || typeof max !== "number") {
    throw new Error(`slider 字段 ${field.key} 的 constraints 缺 min/max，面板画不出轨道`);
  }
  const step = constraints?.step;
  return { min, max, step: typeof step === "number" ? step : 1 };
}

/**
 * 滑轨取值：无值时停在**下界**。
 *
 * 只影响轨道拇指画在哪儿，不写回数据（本层没有任何写路径）。
 * 停在 `min` 而不是 0：0 可能落在区间外，那会是浏览器自己夹一次，
 * 夹完的值和这里算的值就不是一个了。
 */
export function sliderValue(field: PanelField, element: Element): number {
  return numberValue(field, element) ?? sliderRange(field).min;
}

/** 开关取值：只有货真价实的 `true` 才算开，缺值与脏值都按关。 */
export function boolValue(field: PanelField, element: Element): boolean {
  return getFieldValue(element, field.key) === true;
}

/**
 * 下拉候选。`FieldOption.value` 允许 `string | number`（`style.fontWeight` 就是数字），
 * 而 `Select` 的原生 `<option value>` 只能是串，所以在这里 `String()` 一次。
 * 串化会把 `400` 与 `"400"` 折成同一个值，所以回写**不能靠这个串反查**——
 * 候选顺序与 `field.options` 一一对应，按下标取原值即可，见 `selectPatchValue`。
 */
export function selectOptions(
  field: PanelField,
): { value: string; label: string }[] {
  const options: readonly FieldOption[] = field.options ?? [];
  return options.map((option) => ({ value: String(option.value), label: option.label }));
}

/**
 * 下拉当前值（受控显示）。
 *
 * 按**严格相等**在候选里找当前值命中哪一条（`400` 与 `"400"` 在此可分），命中就返回
 * 它的串化形式；找不到（未设置、脏数据、候选外）返回 `""`——即"显示为空"，
 * 不去假装选中第一条。本层只算显示，不写回、也不因不匹配而回调（CHG-025）。
 */
export function selectValue(field: PanelField, element: Element): string {
  const raw = getFieldValue(element, field.key);
  if (typeof raw !== "string" && typeof raw !== "number") return "";
  const options: readonly FieldOption[] = field.options ?? [];
  const hit = options.some((option) => option.value === raw);
  return hit ? String(raw) : "";
}

/** 数值控件的边界透传；没有就不传，交给原语自己的缺省。 */
export function numberBounds(field: PanelField): {
  min: number | undefined;
  max: number | undefined;
  step: number | undefined;
} {
  const constraints = field.constraints;
  return { min: constraints?.min, max: constraints?.max, step: constraints?.step };
}

/**
 * 按下标反查候选的**原始值**（select 回写专用）。
 *
 * `Select` 原语的 `onValueChange` 会带上下标（生产环境由 `data-field-i` / `selectedIndex`
 * 得出），这里用它直接取 `field.options[index].value`，从而保住 `number` / `string` 原类型——
 * 不靠 `String(option.value)` 比对（`400` 与 `"400"` 串化后相同，会静默取到第一条）。
 * 下标越界（占位项、脏事件）返回 `undefined`，调用方据此**不回写**，交给宿主判断。
 */
export function selectPatchValue(field: PanelField, index: number): FieldOption["value"] | undefined {
  const options: readonly FieldOption[] = field.options ?? [];
  return options[index]?.value;
}
