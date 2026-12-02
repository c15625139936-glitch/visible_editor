---
trigger: always_on
alwaysApply: true
---

# 30 · 元素规格与渲染

适用范围：`packages/element-spec`、`packages/renderer`、`packages/editor-ui`、`apps/player`、导出相关代码。

## 分工不可混

| 层 | 负责 | 不许做 |
| --- | --- | --- |
| `schema` | 数据形状与合法性 | 描述"面板长什么样" |
| `element-spec` | 每种元素**可设哪些参数**（`FieldSpec`）、默认值、能力位 | 引入 React、DOM、样式 |
| `renderer` | 参数 → 视觉结果的**唯一实现**，含布局相对值转 px | 依赖编辑器（`editor-ui`） |
| `editor-ui` | 选中、拖拽、缩放手柄、面板宿主 | 自己再画一遍元素内容 |
| `engine` | 时间求值、动画纯函数 | 碰 DOM / React |

**判断口诀**：这个能力播放页要不要？要 → 放 `renderer`；只有编辑时才需要 → 放 `editor-ui`。

## 可设参数

- 面板字段必须由 `ElementSpec.fields` 生成。**禁止**在面板里写 `if (element.type === "text")` 这种分支。
- 新增一个可设参数 = 在 spec 里加一条 `FieldSpec`（`key` / `label` / `control` / `group` / 约束 / `animatable` / `when`），不改面板代码。
- `control` 只用已登记的枚举值（text / textarea / number / slider / color / select / toggle / angle / asset）。要新控件先改 `02` 的映射表，再实现。
- `when` 只控制**显示**，不清数据；被隐藏字段的值要原样保留，否则切换回来会丢内容。

## 渲染

- 所有元素渲染走同一个 `<SceneRenderer>`；编辑画布、播放页、导出宿主都用它。**不允许出现第二套绘制。**
- 未知元素类型必须有兜底占位（灰块 + 类型名），不能白屏、不能抛错中断整帧。
- 时间由 `engine.resolve(scene, t)` 给出，渲染层不得自己算时间或持有动画状态。
- 动画属性取 `AnimatableProperty` 联合类型，不写字符串字面量。`scale` **不分配给任何字段**，由引擎派生（见 CHG-007 与待决 Q1）。
- 导出复用同一渲染树（`renderToCanvas`）；禁止为导出另写一套 Canvas Painter。

## 新增一种元素（六步，顺序不能换）

1. `schema/element.ts` 加类型与约束
2. `element-spec` 加 `ElementSpec`（字段 + 默认值 + 能力位）
3. `renderer` 加渲染实现并注册
4. 面板自动出现（若没有，说明 spec 写漏了，不要去改面板）
5. 加单测：默认值能被 schema 接受、渲染快照稳定
6. 加一条 e2e/Storybook 用例

任何一步想跳过的冲动，通常意味着上一步的设计漏了东西——回去补上一步，不要在下游打补丁。
