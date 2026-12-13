# 49 L4-c 关键帧改值 UI 派发书

> 状态：merged｜产品提交 `5b27096`｜docs 记录 2026-12-14
> 上游：`47 §7-3`（「之后可选：`keyframe.setValue` 的 UI，完成后 T27 的四条命令全部有入口」）、`48 §7-2`（本刀即该建议之一）
> 本刀之后，`keyframe.add` / `remove` / `move` / `setValue` 四条命令**全部**有 UI 入口。

## §0 事实（开工前勘察）

1. `Timeline` 此前**没有块选中概念**：块 `onClick` 只调 `handleBlockClick`，而它对非 `scene` 块直接 `return`；因此关键帧圆点此前是「只能右键删、不能选中」。
2. `keyframeRemoveTargetOf(block)` 已经能产出 `{sceneId, elementId, property, atMs}`，其中 `atMs = block.startMs`（**作品绝对毫秒**）；这个形状正好可以复用作「选中态」与「改值目标」，不必再写第二个 helper。
3. `keyframe.setValue` 命令形状：`{kind, sceneId, elementId, property, atMs, value: unknown}`；`applyKeyframeSetValue` 先要求 `typeof value === "number"`，再用 `frameAt(track, atMs)` 命中，`atMs` 是**轨内相对时刻**（与 add / remove 同口径）。
4. `InspectorPanel` 原先只有两条分支：无选中 → 空态；有选中 → `<Inspector element type onPatch>`。它没有「非元素选中」的表达位置。
5. `EditorContextValue` 没有关键帧选中态；`TimelineBar` 也未接 `onKeyframeSelect`。

## §1 不改清单

- 不动 `apply.ts` 的四条 keyframe 实现与逆命令。
- 不动 `panel-spec.ts` / `FieldRow` / `Inspector`（关键帧区在宿主层，不进面板元数据）。
- 不改 `keyframe.move` 的拖动路径，不改 L4-a / L4-b 的加帧、删帧入口。
- 不让「改值」支持批量或曲线编辑（只改单帧 value，不碰 `easing`）。

## §2 决策

- **D1 选中形状复用删帧目标**：`KeyframeSelection = KeyframeRemoveTarget` 类型别名，`Timeline` 的 `onKeyframeSelect` 也直接吃这个形状。少一个类型、少一套换算，也不可能两处漂移。
- **D2 单击抢在场景点击之前**：块 `onClick` 先取关键帧目标，命中且有回调就 `return`；否则回落 `handleBlockClick`。场景块行为完全不变。
- **D3 选中态进 provider**：`selectedKeyframe` + `selectKeyframe`，与 `selectedElementId` 同级。理由是「右栏显示什么」必须由单一状态源决定；面板自己存副本就会和画布不同步。
- **D4 跨场景不显示**：右栏只在 `selectedKeyframe.sceneId === selectedSceneId` 时渲染关键帧区。跨场景留着会显示一条画布外的轨，比不显示更糟；这样也不必改 `selectScene` 去清状态（少一处耦合）。
- **D5 命中不了就收起**：`readKeyframeValue` 返回 `null`（帧被删 / 被移走）时整块不渲染，等价于选中态自动失效，不留一个改不动的输入框。
- **D6 命令时刻取命中帧的 t**：`keyframeFrameOf` 把「命中帧的 `frameT`」一并返回，命令直接用 `frameT`，**不再自己算一遍**「绝对 − 场景起点 − 元素起点」。少减一级就会整体偏移，重算就是第二次犯同样的错。
- **D7 同值不发命令**：值没变返回 `commands: []`，宿主据此跳过 commit，不写空历史。
- **D8 数字校验两道**：映射层 `Number.isFinite` 拒绝（给人类措辞「请输入数字」），命令层 `typeof value === "number"` 再拦一次；`value` 的 schema 类型是 `unknown`，所以命令层只能做运行期判断。
- **D9 受控程度**：输入框是**非受控 + 失焦 / 回车提交**，不是每敲一键就 commit。理由：每键一条历史会把撤销栈打成噪声；代价是输入过程中画布不预览。

## §3 落地表

| 文件 | 改动 |
| --- | --- |
| `packages/editor-ui/src/timeline/intent-commands.ts` | 新增 `KeyframeSelection`（= `KeyframeRemoveTarget` 别名）、`KeyframeSetValueTarget`、`keyframeFrameOf`、`readKeyframeValue`、`keyframeSetValueCommand` |
| `packages/editor-ui/src/timeline/Timeline.tsx` | props 增 `onKeyframeSelect`；块 `onClick` 先取关键帧目标，命中即 `return`，否则回落 `handleBlockClick` |
| `packages/editor-ui/src/index.ts` | 导出 `keyframeSetValueCommand` / `readKeyframeValue` 与两个类型 |
| `apps/editor/src/app-provider.tsx` | `selectedKeyframe` + `selectKeyframe` 进 context；`useState` + `useCallback` 各一处 |
| `apps/editor/src/TimelineBar.tsx` | 接线 `onKeyframeSelect={selectKeyframe}` |
| `apps/editor/src/InspectorPanel.tsx` | 新增关键帧区（`data-role="keyframe-editor"` / `keyframe-value`），三态：关键帧区 + 元素面板 / 只有关键帧区 / 空态 |
| `apps/editor/src/keyframe-value.test.tsx` | 新建 5 条：命令时刻折成轨内 t（元素起点 500 的用例）、同值不发命令、时刻不命中与 NaN 拒绝、读值成功 / 失效、宿主闭环（单击 → 数值框 → 改值 → doc 更新且可撤销） |

## §4 判据（均已实测）

- `pnpm --filter ./packages/editor-ui typecheck` → `ui_tc_exit=0`；`test` → `109 passed`。
- `pnpm --filter ./apps/editor typecheck` → `app_tc_exit=0`；`test` → `41 passed`（36 → 41）。
- `pnpm turbo run build typecheck test --force` → `32 successful / 31.298s`、`gate_exit=0`。
- 行为判据（真机待验）：时间轴上单击任一圆点 → 右栏顶部出现「关键帧 · x · 500ms」与数值框（显示当前帧值）；改数后失焦 → 画布该元素跳变、时间轴圆点不动；`Cmd+Z` 一步复原；切到另一场景后该区自动消失。

## §5 坑

1. **「连减两级」被我重犯了一次**：第一版 `keyframeSetValueCommand` 自己算 `rawMs = atMs − 场景起点`，漏了元素起点，`timing.start > 0` 的元素会整体偏移。修法是让 `keyframeFrameOf` 把命中帧的 `frameT` 带出来直接用（D6）。新用例故意用 `timing.start = 500`，这条 bug 会立刻算出 500 而不是 0。
2. **tsx 里漏 import `vi`**：`vi.fn()` 在 tsc 报 `Cannot find name 'vi'`、在 vitest 报 `vi is not defined`，一次红两条。写新测试文件时先看现有文件的 import 行。
3. **rebase 与暂存区顺序**：`git add` 之后再 `git rebase` 会被拒（`Your index contains uncommitted changes`）。顺序固定为 **commit → rebase → push**。
4. **`value` 在命令里是 `unknown`**：schema 侧不保证数字，`applyKeyframeSetValue` 才做 `typeof` 判断，所以映射层必须自己先拦 `Number.isFinite`，否则错误要等到 apply 才报。
5. **关键帧区不能靠 `selectedElement` 门控**：单击圆点不一定选中元素；若复用「无元素 → 空态」分支，改值入口永远不出现。面板必须把关键帧区与元素面板做成并列的三态。
6. `data-role="keyframe-value"` 与 `id="keyframe-value"` 同时给：前者供测试查节点，后者给 `<label htmlFor>`，两者别混用。

## §6 停手线

- 不做曲线编辑 / `easing` 修改（那要曲线控件，另立）。
- 不做多点选择、框选、批量改值。
- 不在输入过程中实时预览（D9 的代价，明确接受）。
- 不做「选中帧高亮」之外的视觉打磨（圆点选中态用默认样式即可）。
- 不动 `keyframe.move` 拖动链路。

## §7 下一步

1. 真机验收（Edge）：单击圆点 → 右栏数值框；改值失焦 → 画布跳变；`Cmd+Z` 复原；切场景后区消失；右键删帧后再点原位置 → 区不出现（D5）。
2. **T27 的四条 keyframe 命令至此全部有入口**，`W5` 的关键帧体验闭环完成。
3. 建议下一刀：`T33-c` 第二步（本地 supabase + `saveDoc` / autosave）——`doc-source-notice` 里「保存链路属 T33-c 第二步」这句许诺还没兑现，也是「编辑成果会丢」的唯一缺口。
4. 技术债未清：`IMPLEMENTED_KINDS` 长度断言（现 11）、`MIN_SCENE_MS` 与 `LIMITS.minSceneMs` 双口径、`ElementReorderCommand` 缺 `fromZIndex`、`tracks.test` 的数组式断言。
