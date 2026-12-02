/**
 * 元素规格一致性门禁 G1/G2/G3（X09，对应 02 第 11 节的门禁表）。
 *
 * 定位说明（两条容易被误读的点）：
 * 1. **本模块是开发期 / CI 门禁，不从 index.ts re-export。**它不进运行时依赖图，
 *    所以 `pnpm build` 的产物里没有这些代码，编辑器首包不为它付体积（X12 口径）。
 *    入口是根脚本 `pnpm check:spec` → `vitest run src/consistency.test.ts`。
 * 2. **不 import "zod"。**本包只允许把 `@repo/schema` 当运行时依赖（同 factory.ts
 *    头部的说明），因此这里对 schema 做**结构探测**（shape / options / unwrap /
 *    safeParse 都是 zod 的公开成员），用 unknown + 类型守卫收窄，不引入 instanceof。
 *
 * 三条门禁：
 * - G1 字段双向覆盖：schema 成员的可设根字段 ⇄ spec.fields 的根字段，两个方向都查；
 *   并附带四元素齐全、createDefault 过 schema、nestable 恒 false（CHG-012）。
 * - G2 枚举选项完整：schema 该位置是有穷值集合（z.enum 或字面量 union）时，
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

/** 字段路径的根段：`transform.x` → `transform`，`text` → `text` */
function rootOf(key: string): string {
  const dot = key.indexOf(".");
  return dot === -1 ? key : key.slice(0, dot);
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

function missingInSpec(element: string, root: string): ConsistencyViolation {
  return {
    code: "G1",
    element,
    field: root,
    detail: locate(element, root, "schema 有这个字段但 spec.fields 未覆盖（G1：spec 少）"),
  };
}

function missingInSchema(element: string, root: string, key: string): ConsistencyViolation {
  return {
    code: "G1",
    element,
    field: key,
    detail: locate(element, key, `spec.fields 声明了根字段 ${root}，schema 里没有对应键（G1：spec 多）`),
  };
}

/** G1 主体：根字段双向覆盖 */
function checkFieldCoverage(spec: ElementSpec, member: SchemaNode, out: ConsistencyViolation[]): void {
  const shape = shapeOf(member);
  if (shape === undefined) {
    out.push({
      code: "G1",
      element: spec.type,
      detail: locate(spec.type, undefined, "schema 成员取不到 shape，无法比对字段"),
    });
    return;
  }

  const schemaRoots = new Set(
    Object.keys(shape).filter((key) => !NON_PANEL_FIELDS.includes(key)),
  );
  const specRoots = new Set(spec.fields.map((field) => rootOf(field.key)));

  for (const root of schemaRoots) {
    if (!specRoots.has(root)) out.push(missingInSpec(spec.type, root));
  }
  for (const field of spec.fields) {
    const root = rootOf(field.key);
    if (!schemaRoots.has(root)) out.push(missingInSchema(spec.type, root, field.key));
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
 * 跑一遍三条门禁。纯读，不改注册表、不抛错——有问题就体现在 violations 里。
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
