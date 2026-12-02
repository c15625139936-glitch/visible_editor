/**
 * 属性面板元数据生成（X08，02 第 7 节的面板侧）。
 *
 * 本文件是**纯数据**：没有 React、没有 DOM、没有 store。目录里出现 `import react`
 * 即越界（`<Inspector />` 是 T20 的宿主，素材选择器是 T21/T22）。
 *
 * 三条设计口径：
 * 1. **面板字段全部来自 `spec.fields`**，这里不写任何元素的名字，也不按元素种类分支。
 *    新增一个可设参数 = 在 spec 里加一条 FieldSpec，面板自己长出来（30 号规则）。
 * 2. **PanelSpec 是数据，控件是"绑定"而不是组件**。`CONTROL_BINDINGS` 只记录
 *    "这个 control 该用哪个原语"，不 import 那个原语——一 import 就把 React 拖进来了，
 *    也会让 editor-ui 在编译期绑死 ui 的导出名。
 * 3. **不丢字段**。四种落法里只允许两种：绑定到原语，或者显式 `deferred` 写清降级方式
 *    与后续任务号。"没映射就跳过"是静默丢字段（用户看到面板少一项，没有任何信号），
 *    "没映射就 throw"是四元素面板全体打不开，两者都比显式降级差。
 *
 * 值读写不在这里：X04 已把 `getFieldValue` / `setFieldValue` 放在 `@repo/element-spec`
 * （02 第 7 节的决策是"放 element-spec 而不是 editor-ui，命令层复用同一对函数"），
 * 本包再起一对 `readField` / `writeField` 别名等于给同一个东西第三个名字。
 */
import type { AnimatableProperty, Element } from "@repo/schema";
import {
  type ElementSpec,
  type FieldConstraints,
  type FieldControl,
  type FieldGroup,
  type FieldOption,
  type FieldSpec,
  type FieldUnit,
  getElementSpec,
} from "@repo/element-spec";

/** 折叠区的显示名。`Record` 让"新增一族忘了起名"变成编译错误。 */
const GROUP_LABELS: Record<FieldGroup, string> = {
  layout: "位置与尺寸",
  content: "内容",
  appearance: "外观",
  media: "媒体",
  behavior: "行为",
  advanced: "高级",
};

/**
 * 组顺序由这张表固定，不靠 `fields` 的书写顺序，也不在 spec 里写"排第几"。
 * 新增一族必须同时改 `GROUP_LABELS`（编译期）与这里（运行期）——
 * 只改这里不会报错，但漏改这里会让该组字段在面板上凭空消失，
 * 由 `buildGroups` 的零丢失检查当场抛错兜住。
 */
export const GROUP_ORDER = [
  "layout",
  "content",
  "appearance",
  "media",
  "behavior",
  "advanced",
] as const satisfies readonly FieldGroup[];

/**
 * 单个面板条目。比 `FieldSpec` 少两样：
 * - `group`：分组信息已经由 PanelGroup 的容器表达，条目里再留一份就是两个真相源。
 * - `asset`（素材描述符）：`asset` 控件本期是 deferred，没有消费者；
 *   T21 落地时要么把它加回 PanelField，要么让宿主回读 spec——现在不定，避免猜。
 *
 * 可选键一律写 `| undefined`：全仓 `exactOptionalPropertyTypes` 打开，
 * 而 `FieldSpec` 的可选属性透传下来时值可能是 undefined，不写就只能靠分支绕。
 */
export interface PanelField {
  /** 点分路径，与 FieldSpec.key 同值；写回一律走 element-spec 的 field-path */
  key: string;
  label: string;
  control: FieldControl;
  hint?: string | undefined;
  unit?: FieldUnit | undefined;
  constraints?: FieldConstraints | undefined;
  /** 仅 select 透传（来自 `constraints.options`）；其它控件为 undefined */
  options?: readonly FieldOption[] | undefined;
  animatable?: AnimatableProperty | undefined;
  /** 原样透传，本模块不求值：求值时机与脏检查都是 T20 宿主的事 */
  when?: ((element: Element) => boolean) | undefined;
  required?: boolean | undefined;
}

/** 一个折叠区。空组不产出（`buildPanelSpec` 保证）。 */
export interface PanelGroup {
  id: FieldGroup;
  label: string;
  fields: readonly PanelField[];
}

/** 一种元素的面板形状。 */
export interface PanelSpec {
  type: Element["type"];
  /** 取自 ElementSpec.label，与插入菜单同名，避免两处对不上 */
  label: string;
  groups: readonly PanelGroup[];
}

/**
 * 控件绑定：`primitive` 是 `@repo/ui` 的导出名（字符串，不是 import）。
 * 用字符串而非常量引用，是为了把"面板用什么控件"留在数据层；
 * 代价是改名不会编译报错——由 `panel-spec.test.ts` 扫 ui 的导出面兜住。
 */
export type ControlBinding =
  | {
      kind: "primitive";
      primitive:
        | "Input"
        | "Textarea"
        | "Select"
        | "NumberInput"
        | "Switch"
        | "Color"
        | "Slider";
    }
  | { kind: "deferred"; reason: string };

/**
 * 8 种控件全映射。`Record` 保证编译期齐全：漏一种即报错，
 * 这就是"不许没映射就跳过、也不许 throw"的实现手段。
 */
export const CONTROL_BINDINGS: Record<FieldControl, ControlBinding> = {
  number: { kind: "primitive", primitive: "NumberInput" },
  text: { kind: "primitive", primitive: "Input" },
  textarea: { kind: "primitive", primitive: "Textarea" },
  select: { kind: "primitive", primitive: "Select" },
  switch: { kind: "primitive", primitive: "Switch" },
  slider: { kind: "primitive", primitive: "Slider" },
  color: { kind: "primitive", primitive: "Color" },
  asset: {
    kind: "deferred",
    reason:
      "素材选择器要读 @repo/data 的素材列表并支持上传，@repo/ui 一期无对应原语。" +
      "本期宿主按只读 Input 渲染 URL 文本并禁用编辑入口；选择弹层在 T21 落地，上传在 T22。",
  },
};

/**
 * 由一份规格产面板。独立成函数是为了让测试能在 clone 的 spec 上验"加字段即出现"，
 * 不必往全局注册表里塞假类型（`clearElementSpecs` 不在 element-spec 的公开出口里，
 * 一旦脏了就没法干净地复原）；对外仍只主推 `buildPanelSpec`。
 *
 * 字段零丢失是硬要求：落到这里的所有 control 都已由 `CONTROL_BINDINGS` 覆盖，
 * 唯一的丢失风险是某族进了 `FieldGroup` 却没进 `GROUP_ORDER`——当场抛错，不静默。
 */
export function panelSpecOf(spec: ElementSpec): PanelSpec {
  return { type: spec.type, label: spec.label, groups: buildGroups(spec) };
}

function buildGroups(spec: ElementSpec): PanelGroup[] {
  const groups: PanelGroup[] = [];

  for (const id of GROUP_ORDER) {
    const fields = spec.fields
      .filter((field) => field.group === id)
      .map(toPanelField);
    // 空组不输出：一个空折叠区是噪音，不是"完整性"
    if (fields.length === 0) continue;
    groups.push({ id, label: GROUP_LABELS[id], fields });
  }

  const placed = new Set(groups.flatMap((group) => group.fields.map((field) => field.key)));
  if (placed.size === spec.fields.length) return groups;

  // 到这里说明有字段没落进任何组（族没进 GROUP_ORDER），或两条字段撞了同一个 key。
  // 报出具体 key 与族名：只说"丢了 N 个"逼人来对着 spec 数，等于没写。
  const dropped = spec.fields.filter((field) => !placed.has(field.key));
  const ungrouped = [
    ...new Set(dropped.map((field) => field.group)),
  ].filter((group) => !GROUP_ORDER.includes(group));
  throw new Error(
    `面板字段与 spec 对不上（${spec.type}）：spec ${String(spec.fields.length)} 条，面板 ${String(placed.size)} 条。` +
      (dropped.length > 0
        ? ` 未落组：${dropped.map((field) => `${field.key}(${field.group})`).join(", ")}。`
        : " 没有未落组字段，疑似重复 key。") +
      (ungrouped.length > 0 ? ` GROUP_ORDER 未包含的族：${ungrouped.join(", ")}。` : ""),
  );
}

function toPanelField(field: FieldSpec): PanelField {
  const binding = CONTROL_BINDINGS[field.control];
  if (binding === undefined) {
    // 只有绕过类型系统（把未知字符串塞进 FieldControl）才可能到这里
    throw new Error(`控件 "${field.control}" 没有绑定条目（key: ${field.key}）`);
  }
  return {
    key: field.key,
    label: field.label,
    control: field.control,
    hint: field.hint,
    unit: field.unit,
    constraints: field.constraints,
    // 下拉候选只对 select 有意义；其它控件即便 constraints 里带了 options 也不上浮，
    // 免得宿主拿到一个 select 之外的"候选列表"却不知道该渲染什么
    options: field.control === "select" ? field.constraints?.options : undefined,
    animatable: field.animatable,
    when: field.when,
    required: field.required,
  };
}

/**
 * 按元素类型生成面板规格。未知类型返回 `undefined`——与 registry 同语义：
 * 不抛错（否则四元素面板全体打不开）、不造空面板（空面板会被误读成"这种元素没参数"）。
 *
 * 参数不收在 `Element["type"]` 里：未知类型是这条 API 的合法入参（group 将来会进联合，
 * 存量文档也可能带旧名字），锁死联合只会逼调用方 cast。
 */
export function buildPanelSpec(type: string): PanelSpec | undefined {
  const spec = getElementSpec(type);
  if (spec === undefined) return undefined;
  return panelSpecOf(spec);
}
