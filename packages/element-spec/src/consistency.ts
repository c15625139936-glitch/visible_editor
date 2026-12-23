/**
 * 元素规格一致性门禁 G1/G2/G3（X09，对应 02 第 11 节的门禁表）。
 *
 * 定位说明（两条容易被误读的点）：
 * 1. **本模块是开发期 / CI 门禁，不从 index.ts re-export。**它不进运行时依赖图，
 *    所以 `pnpm build` 的产物里没有这些代码，编辑器首包不为它付体积（X12 口径）。
 *    入口是根脚本 `pnpm check:spec` → `vitest run src/consistency.test.ts`。
 * 2. **不 import "zod"。**本包只允许把 `@repo/schema` 当运行时依赖（同 factory.ts
 *    头部的说明），因此这里对 schema 做**结构探测**：`def.type` / `shape` /
 *    `options` / `unwrap` / `safeParse` 都是 zod 实例上的公开成员，用 unknown +
 *    类型守卫收窄，不引入 instanceof。门禁自己 import zod 会造出第二个实例，
 *    `instanceof` 与 `unwrap()` 行为都会随版本漂（CHG-018）。
 *
 * 三条门禁（编号与 02 第 11 节一一对应，CHG-018）：
 * - G1 字段双向覆盖（**叶子级**）：把成员的 `.shape` 递归展开到底得到完整点分路径，
 *   与 spec.fields 的 key 做双向相等；根段落在 NON_PANEL_FIELDS 的整段不参与。
 *   展开中遇到数组 / `z.record` / 混合 union 等定不下叶子集合的形状**直接抛错**
 *   （fail-closed，CHG-018）——跳过会让门禁随 schema 演进静默变弱。
 *   并附带四元素齐全、createDefault 过 schema、nestable 恒 false（CHG-012）。
 * - G2 枚举值域完整：schema 该路径是有穷值集合（`z.enum` 或字面量 `z.union`）时，
 *   spec 的 options 必须与它完全相等；schema 不是有穷集合却给了 options 也报。
 * - G3 animatable 合法：必须是 AnimatableProperty 成员，且 `scale` 不得分配给任何
 *   field（CHG-007：scale 由 engine 派生）。
 */
import { AnimatableProperty, Element } from "@repo/schema";
import { listElementSpecs } from "./registry";
import type { ElementSpec, FieldSpec } from "./types";

export type ConsistencyCode = "G1" | "G2" | "G3";

export interface ConsistencyViolation {
  code: ConsistencyCode;
  /** 出问题的元素类型；全局性结论（如四元素齐全）可以没有 */
  element?: string;
  /** 出问题的字段路径；元素级结论可以没有 */
  field?: string;
  /** 人读的一行说明，开头固定为 `<element>.<field>：`，方便直接定位 */
  detail: string;
}

export interface ConsistencyReport {
  ok: boolean;
  violations: ConsistencyViolation[];
}

/**
 * 系统字段（面板不单独声明的那些）。来源逐条登记，避免"凭印象列名单"：
 * - `id` / `type`：schema `element.ts` 的 baseFields + 判别键，由工厂与命令层负责
 * - `name`：baseFields，编辑入口在图层面板重命名
 * - `zIndex`：baseFields，编辑入口在图层面板与时间轴
 * - `timing`：baseFields（`{ start, duration }`），编辑入口在时间轴（L2 轨）
 * - `transform`：baseFields，但它的**子键**是面板字段（`transform.x` 等），见下
 * - `opacity` / `locked`：baseFields，同样是面板字段（滑杆 / 开关），见下
 * - `visible`：**不在 schema 元素字段里**，是 engine 求值算出的
 *   `ResolvedElement.visible`。列在这里是为了挡住"把它当可设参数塞进 spec"的写法。
 * - `runs`（E-03）：富文本分段是**数组**，不是标量面板字段。它的编辑器是右栏
 *   「分段」区（apps/editor 的 TextRichSection），走 `text.runs` 命令整组写入。
 *   登记在这里是为了让 G1 不把它当成"spec 漏声明"——数组叶子在这里是 fail-closed
 *   抛错的形状，而它本来就不该出现在标量字段表里。
 */
export const SYSTEM_FIELDS = [
  "id",
  "type",
  "name",
  "zIndex",
  "timing",
  "transform",
  "visible",
  "opacity",
  "locked",
  "runs",
  /**
   * 强调动画（`A-03`）。不进面板字段表：它不是"设一个数值"，而是一排互斥的预设按钮
   * （脉冲/抖动/闪烁/漂浮/无），语义上更接近 `locked` 这类开关而不是 `opacity` 这类标量。
   * 放在这里 = G1 不要求四个元素的 spec 各声明一份，与 `timing` / `name` 同一处理。
   */
  "emphasis",
] as const;

/**
 * 系统字段里那 3 个"其实是可设参数"的：transform / opacity / locked。
 * spec 以 `transform.x`（点分子键）/ `opacity` / `locked` 的形式声明它们，
 * 所以比对时**不能**把它们从两侧减掉——按任务口径把 9 个全减掉的话，
 * 四个元素的 spec 都会因为"多了 transform、opacity、locked"而报 G1，门禁在现状下直接红。
 */
const PANEL_DECLARED_FIELDS: readonly string[] = ["transform", "opacity", "locked"];

/**
 * G1 比对时真正从两侧减掉的 6 个。由 SYSTEM_FIELDS 派生，不再手写第二份名单，
 * 免得以后只改了一处。留下的 3 个照查，靠 rootOf 取点分路径的根段来对齐。
 */
const NON_PANEL_FIELDS: readonly string[] = SYSTEM_FIELDS.filter(
  (key) => !PANEL_DECLARED_FIELDS.includes(key),
);

/** 一期固定的四种元素（CHG-012：group 不是元素类型） */
const REQUIRED_TYPES: readonly string[] = ["text", "image", "video", "shape"];

/** AnimatableProperty 的合法成员，唯一来源是 schema */
const ANIMATABLE_VALUES: readonly string[] = AnimatableProperty.options;

/** CHG-007：scale 不分配给任何 field，由 engine 按等比缩放派生 */
const FORBIDDEN_ANIMATABLE = "scale";

/** 探测 schema 对象用的最小形状；具体类型一律 unknown + 守卫 */
type SchemaNode = unknown;

interface SafeParseIssue {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

interface SafeParseLike {
  readonly success: boolean;
  readonly error?: { readonly issues?: readonly SafeParseIssue[] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 剥掉 ZodOptional / ZodNullable / ZodDefault 这类包装，取到真正描述取值的层 */
function unwrapSchema(node: SchemaNode): SchemaNode {
  let current = node;
  for (let depth = 0; depth < 8; depth += 1) {
    if (!isRecord(current)) return current;
    const unwrap = current["unwrap"];
    if (typeof unwrap !== "function") return current;
    // unwrap 是 zod 的公开方法（无参、返回内层 schema），这里只按函数签名调用一次
    current = (unwrap as () => unknown)();
  }
  return current;
}

/** 取一个 schema 节点的字段表（ZodObject.shape），已剥包装 */
function shapeOf(node: SchemaNode): Record<string, unknown> | undefined {
  const inner = unwrapSchema(node);
  if (!isRecord(inner)) return undefined;
  const shape = inner["shape"];
  return isRecord(shape) ? shape : undefined;
}

/**
 * 取一个 schema 节点的**有穷值集合**：
 * - `z.enum([...])` → options 是字符串数组
 * - `z.union([z.literal(400), ...])` → options 是带 `value` 的字面量 schema
 * 其它（number / string / boolean / url / 混合 union）返回 undefined，表示"值域开放"。
 */
function finiteValuesOf(node: SchemaNode): readonly (string | number)[] | undefined {
  const inner = unwrapSchema(node);
  if (!isRecord(inner)) return undefined;
  const options = inner["options"];
  if (!Array.isArray(options) || options.length === 0) return undefined;

  const first = options[0];
  if (typeof first === "string") {
    return options.every((item) => typeof item === "string")
      ? (options as readonly string[])
      : undefined;
  }
  const values: (string | number)[] = [];
  for (const option of options) {
    if (!isRecord(option)) return undefined;
    const value = option["value"];
    if (typeof value !== "string" && typeof value !== "number") return undefined;
    values.push(value);
  }
  return values;
}

/** 按点分路径在 shape 上逐段下钻；任一段不存在返回 undefined（由 G1 负责报缺失） */
function drill(member: SchemaNode, path: string): SchemaNode | undefined {
  let current: SchemaNode = member;
  for (const segment of path.split(".")) {
    const shape = shapeOf(current);
    if (shape === undefined) return undefined;
    const next = shape[segment];
    if (next === undefined) return undefined;
    current = next;
  }
  return current;
}

/**
 * 剥包装后判断节点的形状类别。`def` 是 zod v4 挂在每个 schema 实例上的公开属性，
 * `def.type` 就是类别判别键（实测：strictObject→"object"、url→"string"、
 * record→"record"、混合 union→"union"）。读不到 `def.type` 时退回结构标记兜底，
 * 两条路都认不出返回 undefined，由 `collectLeafPaths` fail-closed 抛错。
 */
function schemaKind(node: SchemaNode): string | undefined {
  const inner = unwrapSchema(node);
  if (!isRecord(inner)) return undefined;
  const def = inner["def"];
  if (isRecord(def) && typeof def["type"] === "string") return def["type"];
  if (isRecord(inner["shape"])) return "object";
  if (inner["element"] !== undefined) return "array";
  if (inner["keyType"] !== undefined || inner["valueType"] !== undefined) return "record";
  if (Array.isArray(inner["options"])) return "union";
  return undefined;
}

/**
 * 定不下叶子集合的形状（CHG-018 fail-closed）：一律抛错，不许静默跳过。
 * 今天跳过一个数组，明天就没人知道面板少了一整块字段。
 */
const NON_EXPANDABLE_KINDS: readonly string[] = [
  "array",
  "record",
  "tuple",
  "set",
  "map",
  "promise",
  "intersection",
  "unknown",
  "any",
  "function",
];

/** 环形引用护栏：真出现自引用时抛错，而不是把栈打爆 */
const MAX_LEAF_DEPTH = 12;

/** schema 形状超出门禁可比对的范围；抛出而不是降级成 violation */
class NonExpandableShapeError extends Error {}

/**
 * 把一个 schema 成员展开成叶子点分路径——G1 的 schema 侧（CHG-018）。
 *
 * - 减项只作用在**根段**：`timing` / `id` / `name` 等整段不进比对，
 *   而 `transform` 这类面板声明了的系统字段照常下钻到 `transform.x`
 * - 层数不预设：`style` 下还挂对象就继续钻；`stroke` 这种可选嵌套对象剥包装后一样展开
 * - 枚举 / 字面量 / 字面量 union 算叶子（值域有限，G2 再去查 options 对齐）
 *
 * 导出只为让门禁用例能直接喂假形状验 fail-closed；不从 index.ts re-export。
 */
export function collectLeafPaths(element: string, member: SchemaNode): string[] {
  const rootShape = shapeOf(member);
  if (rootShape === undefined) {
    throw new NonExpandableShapeError(
      locate(element, undefined, "取不到 shape，G1 无法展开叶子路径（fail-closed / CHG-018）"),
    );
  }

  const leaves: string[] = [];
  const walk = (node: SchemaNode, path: string, depth: number): void => {
    if (depth > MAX_LEAF_DEPTH) {
      throw new NonExpandableShapeError(
        locate(element, path, `展开深度超过 ${MAX_LEAF_DEPTH} 层，疑似环形引用（fail-closed / CHG-018）`),
      );
    }
    const kind = schemaKind(node);
    if (kind === undefined) {
      throw new NonExpandableShapeError(
        locate(element, path, "认不出 schema 形状类别，不敢当叶子放过（fail-closed / CHG-018）"),
      );
    }
    if (kind === "object") {
      const shape = shapeOf(node);
      const keys = shape === undefined ? [] : Object.keys(shape);
      if (keys.length === 0) {
        throw new NonExpandableShapeError(
          locate(element, path, "空 object 没有叶子，G1 无法比对（fail-closed / CHG-018）"),
        );
      }
      for (const key of keys) walk(shape?.[key], `${path}.${key}`, depth + 1);
      return;
    }
    if (NON_EXPANDABLE_KINDS.includes(kind)) {
      throw new NonExpandableShapeError(
        locate(element, path, `形状 "${kind}" 定不下叶子集合，G1 拒绝比对（fail-closed / CHG-018）`),
      );
    }
    if (kind === "union" && finiteValuesOf(node) === undefined) {
      throw new NonExpandableShapeError(
        locate(element, path, "混合 union 值域不定，G1 拒绝比对（fail-closed / CHG-018）"),
      );
    }
    leaves.push(path);
  };

  for (const key of Object.keys(rootShape)) {
    if (NON_PANEL_FIELDS.includes(key)) continue;
    walk(rootShape[key], key, 1);
  }
  return leaves.sort();
}

function unionMembers(): ReadonlyMap<string, SchemaNode> {
  const members = new Map<string, SchemaNode>();
  const options: readonly SchemaNode[] = Element.options;
  for (const option of options) {
    const shape = shapeOf(option);
    const discriminator = shape?.["type"];
    if (!isRecord(discriminator)) continue;
    const value = discriminator["value"];
    if (typeof value === "string") members.set(value, option);
  }
  return members;
}

/** detail 统一带上前缀，保证"看一眼就知道去哪个元素哪个字段" */
function locate(element: string | undefined, field: string | undefined, message: string): string {
  const target = field === undefined ? element : `${element}.${field}`;
  return `${target ?? "全局"}：${message}`;
}

/** 方向写进 detail：使用者关心的是"哪个元素的哪条路径对不上"，不是方向本身（CHG-018） */
function missingInSpec(element: string, path: string): ConsistencyViolation {
  return {
    code: "G1",
    element,
    field: path,
    detail: locate(element, path, "schema 有这个叶子字段但 spec.fields 未覆盖（G1：spec 少）"),
  };
}

function missingInSchema(element: string, key: string): ConsistencyViolation {
  return {
    code: "G1",
    element,
    field: key,
    detail: locate(element, key, "spec.fields 有这个 key，schema 里没有对应叶子路径（G1：spec 多）"),
  };
}

/**
 * G1 主体：叶子路径双向覆盖。
 *
 * 两侧都是完整点分路径，不再取根段——根段比对只能证明"这个子对象存在过"，
 * 证明不了"每个能改的字段都被声明"，`style.fontFamily` 就是这么漏网的（CHG-018）。
 * 注：schema 侧已在根段减掉 NON_PANEL_FIELDS，所以 spec 写 `timing.start`
 * 会被当成"spec 多"报出来——时间轴管的字段不该出现在面板里，这是故意不对齐。
 */
function checkFieldCoverage(spec: ElementSpec, member: SchemaNode, out: ConsistencyViolation[]): void {
  const leafSet = new Set(collectLeafPaths(spec.type, member));
  const specKeys = new Set(spec.fields.map((field) => field.key));

  for (const path of [...leafSet].sort()) {
    if (!specKeys.has(path)) out.push(missingInSpec(spec.type, path));
  }
  for (const key of [...specKeys].sort()) {
    if (!leafSet.has(key)) out.push(missingInSchema(spec.type, key));
  }
}

/** G1 附带①：默认实例必须过 schema 对应成员的校验（id 由门禁补，与 createElement 同规则） */
function checkDefaultParses(
  spec: ElementSpec,
  member: SchemaNode,
  out: ConsistencyViolation[],
): void {
  const inner = unwrapSchema(member);
  const safeParse = isRecord(inner) ? inner["safeParse"] : undefined;
  if (typeof safeParse !== "function") {
    out.push({
      code: "G1",
      element: spec.type,
      detail: locate(spec.type, undefined, "schema 成员没有 safeParse，无法校验默认实例"),
    });
    return;
  }
  const probe = { ...spec.createDefault(), id: "consistency-probe" };
  const result = (safeParse as (data: unknown) => SafeParseLike)(probe);
  if (result.success) return;

  const first = result.error?.issues?.[0];
  const where = first === undefined ? "" : `（${first.path.join(".")}：${first.message}）`;
  out.push({
    code: "G1",
    element: spec.type,
    detail: locate(spec.type, undefined, `createDefault() 未通过 schema 校验${where}`),
  });
}

/** G1 附带②：nestable 一律 false（CHG-012） */
function checkNestable(spec: ElementSpec, out: ConsistencyViolation[]): void {
  if (!spec.capabilities.nestable) return;
  out.push({
    code: "G1",
    element: spec.type,
    detail: locate(spec.type, undefined, "capabilities.nestable 必须为 false（CHG-012：一期无容器元素）"),
  });
}

/** G2：spec 的 options 与 schema 的有穷值集合对齐 */
function checkEnumOptions(
  spec: ElementSpec,
  member: SchemaNode,
  field: FieldSpec,
  out: ConsistencyViolation[],
): void {
  const node = drill(member, field.key);
  if (node === undefined) return; // 路径本身不存在由 G1 报，这里不重复

  const schemaValues = finiteValuesOf(node);
  const specOptions = field.constraints?.options;

  if (schemaValues === undefined) {
    if (specOptions !== undefined && specOptions.length > 0) {
      out.push({
        code: "G2",
        element: spec.type,
        field: field.key,
        detail: locate(
          spec.type,
          field.key,
          `schema 不是有穷值集合（不是 z.enum / 字面量 union），spec 却给了 ${specOptions.length} 个 options（G2）`,
        ),
      });
    }
    return;
  }

  const specValues = new Set((specOptions ?? []).map((option) => option.value));
  const expected = new Set(schemaValues);
  const missing = schemaValues.filter((value) => !specValues.has(value));
  const extra = [...specValues].filter((value) => !expected.has(value));

  if (missing.length === 0 && extra.length === 0) return;
  out.push({
    code: "G2",
    element: spec.type,
    field: field.key,
    detail: locate(
      spec.type,
      field.key,
      `options 与 schema 值集不等（G2）。schema=[${schemaValues.join("|")}]` +
        (missing.length > 0 ? ` 缺:${missing.join("|")}` : "") +
        (extra.length > 0 ? ` 多:${extra.join("|")}` : ""),
    ),
  });
}

/** G3：animatable 合法，且 scale 不分配给任何 field */
function checkAnimatable(spec: ElementSpec, field: FieldSpec, out: ConsistencyViolation[]): void {
  const animatable = field.animatable;
  if (animatable === undefined) return;

  if (animatable === FORBIDDEN_ANIMATABLE) {
    out.push({
      code: "G3",
      element: spec.type,
      field: field.key,
      detail: locate(spec.type, field.key, "scale 不得分配给任何 field（G3 / CHG-007：由 engine 派生）"),
    });
    return;
  }
  if (!ANIMATABLE_VALUES.includes(animatable)) {
    out.push({
      code: "G3",
      element: spec.type,
      field: field.key,
      detail: locate(
        spec.type,
        field.key,
        `animatable="${String(animatable)}" 不在 AnimatableProperty 里（G3），合法值：${ANIMATABLE_VALUES.join("|")}`,
      ),
    });
  }
}

/**
 * 跑一遍三条门禁。纯读，不改注册表；违规进 violations。
 *
 * **会抛错的一种情形**：某个成员的形状展不开（数组 / `z.record` / 混合 union /
 * 空 object / 认不出类别）。那种情况下 violations 列表本身就不可信，
 * 降级成一条 violation 等于把"查不动"伪装成"查过了"（CHG-018 fail-closed）。
 */
export function checkConsistency(): ConsistencyReport {
  const violations: ConsistencyViolation[] = [];
  const specs = listElementSpecs();
  const members = unionMembers();

  // spec.type 是字面量联合，这里扩成 string[] 才能让 includes 接住 REQUIRED_TYPES
  const registered: string[] = specs.map((spec) => spec.type);
  const absent = REQUIRED_TYPES.filter((type) => !registered.includes(type));
  const surplus: string[] = registered.filter((type) => !REQUIRED_TYPES.includes(type));
  if (absent.length > 0 || surplus.length > 0 || specs.length !== REQUIRED_TYPES.length) {
    violations.push({
      code: "G1",
      detail: locate(
        undefined,
        undefined,
        `元素种类必须恰好是 ${REQUIRED_TYPES.join("/")}（G1）。当前=[${registered.join("|")}]` +
          (absent.length > 0 ? ` 缺:${absent.join("|")}` : "") +
          (surplus.length > 0 ? ` 多:${surplus.join("|")}` : ""),
      ),
    });
  }

  for (const spec of specs) {
    const member = members.get(spec.type);
    if (member === undefined) {
      violations.push({
        code: "G1",
        element: spec.type,
        detail: locate(spec.type, undefined, "schema 联合里没有这个 type 的成员（G1）"),
      });
      continue;
    }
    checkFieldCoverage(spec, member, violations);
    checkDefaultParses(spec, member, violations);
    checkNestable(spec, violations);
    for (const field of spec.fields) {
      checkEnumOptions(spec, member, field, violations);
      checkAnimatable(spec, field, violations);
    }
  }

  return { ok: violations.length === 0, violations };
}
