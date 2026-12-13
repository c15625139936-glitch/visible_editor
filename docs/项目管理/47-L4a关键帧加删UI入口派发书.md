# 47 L4-a 关键帧加删 UI 入口派发书

> 状态：merged｜产品提交 `07cf246`（rebase 后 `f49576e`）｜docs 记录 2026-12-14
> 上游：`41`（T27 三条 keyframe 命令已 merged，但停在测试层）、`44 §5-6`（同型缺口：命令有、入口无）、`45`（T44-a 提示条，本刀复用其通道）
> 本刀之后，`keyframe.add` / `keyframe.remove` 终于有可点的入口；`keyframe.move` / `setValue` 的入口仍缺，见 §7。

## §0 事实（开工前勘察）

1. 关键帧**早就画出来了**：`tracks.ts` 把 `scene.animations` 摊成 `kind: "keyframe"` 的零宽块，`rowKey` 复用元素行，`startMs = 场景起点 + 元素起点 + frame.t`，最小可见 2px。
2. `Timeline.tsx` 的块 JSX 已有 `data-kind` / `data-lane` 与 `onDoubleClick`，但双击只调 `splitBlock`；而 `TimelineBar` **从未传 `onBlockSplit`**，所以真实 app 里双击是死动作。
3. 关键帧拖动链路已通：`onBlockMove` 带 `keyframeIndex + property + mode: "move"`，`moveIntentToCommands` 里 `toMs = round(startMs - sceneStartMs - element.timing.start)`。
4. `keyframe.add` 命令形状：`{sceneId, elementId, property, atMs, value}`，`atMs` **相对元素起点**；`keyframe.remove` 同形无 `value`；`applyKeyframeRemove` 剩 1 帧时显式 `VALIDATION`。
5. 一个元素的多条轨**共用同一行**（`rowKey = L2:${element.id}`），因此「双击加帧」天然无法判定属性。

## §1 不改清单

- 不动 `tracks.ts` 的行划分（多轨拆行是 `L4-b`，会牵动行数与既有断言）。
- 不动 `apply.ts` 的四条 keyframe 命令与逆。
- 不改 `EditorProvider` 的 `applyDocCommands` 语义，只**加**一个上报口 `reportCommandError`。
- 不让双击在**没有** `onKeyframeAdd` 时改行为（包级仍走分割，既有 `Timeline.test` 不受影响）。

## §2 决策

- **D1 双击语义分级**：`onKeyframeAdd` 存在且块是 `element` → 加帧并 `return`；否则回落到 `splitBlock`。既保住包级契约，又让 app 拿到真动作。
- **D2 加帧取值取前一帧**（已确认口径）：加帧只当锚点，插值在该点前后连续，画面不变；代价是不能凭空给新值，改值归 `keyframe.setValue`（尚未接 UI）。
- **D3 时刻夹进元素区间**：`rawMs = round(atMs - 场景起点 - 元素起点)`，再 `clamp(0, timing.duration)`。双击落在块边缘/块外都不会造出越界帧。
- **D4 同时刻拒绝**：`t` 已存在直接 `ok:false`。schema 要求关键帧严格递增，硬插会整条 `VALIDATION`，不如在映射层给准话。
- **D5 多轨拒绝并点名属性**：`tracks.length > 1` 时返回「有 N 条动画轨（x / opacity），多轨共行无法判定属性」，而不是随便挑第一条——那会静默改错属性。
- **D6 删帧双保险**：映射层先拦「只剩 1 帧」，命令层 `applyKeyframeRemove` 再拦一次。重复是有意的：前者能给出人类措辞，后者是数据保护的最后一道。
- **D7 映射层拒绝也走提示条**：`reportCommandError(label, message)` 写进 provider，复用 T44-a 的 `CommandErrorNotice`。否则「双击没反应」会以另一种形式复活。
- **D8 倍率只用 `pxPerMs`**：`offsetX / pxPerMs` 直接换算，不复用 `pxToMs`（后者 `Math.max(0,…)` 对负位移不安全，虽此处不会为负，但保持仓库单一纪律更省心）。

## §3 落地表

| 文件 | 改动 |
| --- | --- |
| `packages/editor-ui/src/timeline/intent-commands.ts` | 新增 `KeyframeAddTarget` / `KeyframeRemoveTarget` 与 `keyframeAddCommand` / `keyframeRemoveCommand`（141 → 265 行） |
| `packages/editor-ui/src/timeline/intent-commands.test.ts` | 追加 9 条（6 加 + 3 删）：中间加帧取前值、越尾夹取、同刻拒绝、无前帧拒绝、多轨拒绝、无轨拒绝、正常删帧、剩一帧拒绝、时刻不命中拒绝 |
| `packages/editor-ui/src/timeline/Timeline.tsx` | 新增两个可选 props、`keyframeAddTargetOf` / `keyframeRemoveTargetOf` 纯 helper、双击优先加帧、右键删帧（`preventDefault`） |
| `packages/editor-ui/src/index.ts` | 追加导出两个函数与两个类型 |
| `apps/editor/src/TimelineBar.tsx` | 接线两个回调：映射成功走 `applyDocCommands`，失败走 `reportCommandError` |
| `apps/editor/src/app-provider.tsx` | `EditorContextValue` 增 `reportCommandError`，实现为 `setCommandError({kind:"VALIDATION"})` |
| `apps/editor/src/timeline-keyframe.test.tsx` | 新建 3 条：双击元素块抛加帧目标、右键关键帧块抛删帧目标（属性 `x`）、无回调时右键不抛错 |

## §4 判据（均已实测）

- `pnpm --filter ./packages/editor-ui typecheck` → `ui_tc_exit=0`；`pnpm --filter ./apps/editor typecheck` → `app_tc_exit=0`（**先 build `@repo/editor-ui`**，否则 apps 读旧 dist 类型）。
- `pnpm --filter ./packages/editor-ui test` → `107 passed`（98 → 107）。
- `pnpm --filter ./apps/editor test` → `34 passed`（31 → 34）。
- `pnpm turbo run build typecheck test --force` → `32 successful / 33.275s`、`gate_exit=0`。
- 行为判据：双击元素块后时间轴上多出一个 2px 圆点；右键它整条消失且 `Cmd+Z` 能一步复原；双击同一位置第二次会看到「该时刻已有关键帧」提示条。

## §5 坑

1. **dist 类型滞后**：改 `packages/editor-ui/src` 后，`apps/editor` 的 `tsc` 仍读 `dist`，报 `has no exported member 'keyframeRemoveCommand'`。必须先 `pnpm --filter ./packages/editor-ui build`。
2. **双击语义冲突**：`onDoubleClick` 原本绑 `splitBlock`，直接改写会让包级「双击分割」用例失效。用「有回调才抢，否则回落」的写法两边都保住。
3. **零宽块的点击目标**：关键帧块 `startMs === endMs`，靠 `MIN_BLOCK_WIDTH_PX = 2` 才有可点面积；右键必须 `preventDefault`，否则弹浏览器菜单。
4. **`offsetX` 在 jsdom 恒 0**：所以测试只断言「时刻落在块区间内」，精确毫秒归真机；`Number.isFinite` 兜底避免拿到 `undefined`。
5. **帧 `t` 是相对元素起点**：连减两级（场景起点 + 元素起点），与 `keyframe.move` 的算法完全对称，写错一级就会整体偏移一个元素起点。
6. **终态保护重复两处**（映射层 + 命令层）是有意的，不是疏漏；只留命令层会让提示条只能说「至少保留 1 帧」的机器话。

## §6 停手线

- 不做多轨拆行（`L4-b`）：会改 `tracks.ts` 的行划分与 `Timeline.test` 的行数断言，属另一刀。
- 不做 `keyframe.setValue` 的 UI（改值需要 Inspector 侧的关键帧编辑器，另立）。
- 不做框选/多选关键帧、批量删除。
- 不给「双击空白行」加帧：行没有独立 DOM 节点，得先有行容器，属 `L4-b` 的连带改造。

## §7 下一步

1. 真机验收（Edge）：双击 `第一幕：标题` 的块中间 → 出现圆点；右键圆点 → 消失且 `Cmd+Z` 复原；双击同一像素两次 → 提示条说「该时刻已有关键帧」。
2. 建议下一刀 `L4-b`：**多轨拆行**。把关键帧行从元素行拆成 `L2:${elementId}:${property}`，顺带解决「多轨共行无法判定属性」与「双击空白行加帧」两个问题；代价是 `tracks.test` / `Timeline.test` 的行数断言要同步改。
3. 之后可选：`keyframe.setValue` 的 UI（选中帧 → Inspector 出现该属性数值框），完成后 T27 的四条命令全部有入口。
4. 技术债未清：`IMPLEMENTED_KINDS` 长度断言（现 11）、`MIN_SCENE_MS` 与 `LIMITS.minSceneMs` 双口径、`ElementReorderCommand` 缺 `fromZIndex`。
