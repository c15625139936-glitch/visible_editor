---
trigger: always_on
alwaysApply: true
---

# 20 · 模型与校验（zod v4）

适用范围：`packages/schema`，以及任何读写 `Doc` 的代码。

## 唯一校验层

- 校验只用 **zod v4**。禁止手写校验函数、禁止 `if (arr.length > LIMITS.x) throw`。
- 需要跨字段规则时用 `.superRefine`，不要拆成"先 parse 再补一堆 if"。
- 对外只暴露四个入口：`parseDoc`、`safeParseDoc`、`describeIssues`、`issuesAsTree`。业务代码不得直接 `DocSchema.safeParse`。

## 结构约定

| 文件 | 职责 |
| --- | --- |
| `constants.ts` | `SCHEMA_VERSION` 与 `LIMITS`，所有数字上限只在这里出现 |
| `common.ts` | `Id` / `Milliseconds` / `Ratio` / `HexColor` / `Easing` / `Transform` / `Timing` |
| `element.ts` | 元素联合类型与各元素自己的字段 |
| `scene.ts` | `AudioCue`、`Scene` 与场景级 `superRefine` |
| `doc.ts` | `Canvas`、`DocSchema` |
| `parse.ts` / `migrate.ts` | 入口与版本迁移 |

- 类型从 schema **推导**（`z.infer`），不要手写一份 `interface` 再和 schema 对表——两份定义必然漂移。
- 数字上限、枚举值不在业务代码里重复字面量，一律从 `constants` / schema 导出的类型取。
- 时间只用整数毫秒；比例用 0–1 的 `Ratio`；颜色用 `HexColor`。不要引入 `Date`、不要用浮点秒。

## 版本与迁移

- 任何**破坏性**结构变更：升 `SCHEMA_VERSION`，在 `migrate.ts` 加一条迁移，并写测试覆盖"旧文档能被读进来"。
- 只加可选字段不算破坏性变更，`SCHEMA_VERSION` 不动。
- 迁移函数必须是纯函数：旧对象进、新对象出，不改入参。

## 错误信息

- `describeIssues` 输出的路径要能定位到具体元素（`scenes[3].elements[7].width`），不要只给一句"校验失败"。
- 校验失败不得吞掉异常继续执行；调用方要么中止，要么显式走降级分支。
