# 44 · T26-e 派发书（L1 场景块右缘 trim 接线）

> 批次 W3 · 角色 R2 · 包 `@repo/editor-ui` · 前置 T26-b2（scene.trim 命令）+ T26-d（场景块独立手势）· 落地 `4f19283` → rebase `c81401a`

## §0 事实（动手前实测）

1. `intent-commands.ts` 的 `scene` 分支开头就是 `if (intent.mode !== "move") return { ok: false, reason: "场景块只支持整体重排，改时长会让元素 timing 越界" }`——`scene.trim` 命令已经可用，但映射层把 trim 意图一律打死。
2. `Timeline.tsx` 的 trim 手柄只在 `draggable` 分支渲染，而 `draggable` 显式排除 `entry.block.kind !== "scene"`——场景块没有任何 trim 手柄。
3. `beginDrag` 里已有 `event.preventDefault()` 与 `event.stopPropagation()`，并且 `setPointerCapture` 打在**块本体**（`closest('[data-role="timeline-block"]')`）。这意味着手柄上的 `pointerdown` 不会冒泡到父块的 `beginSceneDrag`，而 `pointerup` 会落到块本体。
4. `beginDrag` 走 `applyDrag`，其中 `clampTiming` 把时长夹在本场景区间 `sceneBounds`——对场景块 trim-end 来说，`sceneBounds.durationMs` 就是当前场景时长，想拉长会被夹回原长。
5. 场景块的事件处理器是三元嵌套：`sceneDraggable ? finishSceneDrag : draggable ? finishDrag : undefined`。
6. `MIN_SCENE_MS` 在 `@repo/editor-ui` 里没有现成常量，`layout.ts` 只有像素相关常量。

## §1 不改清单

- 不做左缘（`trim-start`）场景 trim：场景起点由前面场景累积决定，改起点等于挪整条时间轴，另立一刀。
- 不复用 `beginDrag` / `applyDrag`（`clampTiming` 会把拉长夹回原长）。
- 不把 `scene.trim` 的失败原因透到 UI（`applyDocCommands` 只返回布尔，这是已知缺口，归异常态）。
- 不动 `scene.trim` 的命令层实现（T26-b2 已定口径）。
- 不在 `@repo/editor-ui` 里引 `@repo/schema` 的 `LIMITS`（避免新增跨包运行期依赖），用本地常量并对齐。

## §2 裁决

- **D1 映射层放行 `trim-end`，仍拒 `trim-start`**：`trim-end` 直接产出 `{ kind: "scene.trim", sceneId, durationMs }`，同值时返回空命令（不 commit 空步）；`trim-start` 的 reason 改写成「左缘 trim 会把场景起点前移，另立一刀」。
- **D2 场景 trim 用独立手势 `SceneTrimState`**，字段与 `SceneDragState` 同构但把 `durationMs` 换成 `originDurationMs`。与重排共用 `blockId`，靠 state 区分是哪一种拖拽。
- **D3 trim 的收尾挂在块事件、按 `sceneTrim !== null` 优先分发**：手柄的 `pointerdown` 把 capture 给了块本体，`pointerup` 必然落到块的 `onPointerUp`；不优先判 `sceneTrim`，就会被 `finishSceneDrag` 当成换位，发出 `mode: "move"` 的意图。
- **D4 手柄的 `pointerdown` 里 `preventDefault + stopPropagation`**，与 `beginDrag` 一致；否则父块的 `beginSceneDrag` 会随后覆盖状态。
- **D5 位移手算 `deltaPx / pxPerMs`**，不用 `pxToMs`（它 `Math.max(0, …)`，缩短方向的负位移会被夹成 0）。
- **D6 时长下限 clamp 到 `MIN_SCENE_MS = 100`**（本地常量，注释对齐 `schema` 的 `LIMITS.minSceneMs`）。上限交给命令层（`maxSceneMs`）与 `scene.trim` 的 `VALIDATION`。
- **D7 手柄只在 `sceneDraggable && widthPx >= TRIM_MIN_BLOCK_PX` 时渲染**，与元素块手柄同一阈值，避免窄块上出现抓不住的手柄。

## §3 落地（`4f19283`，4 files / +151 −4）

| 文件 | 内容 |
| --- | --- |
| `intent-commands.ts` | `scene` 分支新增 `trim-end` 出口，`trim-start` 的 reason 改写 |
| `Timeline.tsx` 617 → 约 700 | `MIN_SCENE_MS`、`SceneTrimState`、`sceneTrim` state、`beginSceneTrim` / `updateSceneTrim` / `finishSceneTrim` / `cancelSceneTrim`、块事件三元改四元（`sceneTrim` 优先）、右缘手柄渲染 |
| `intent-commands.test.ts` 11 → 13 | 新增「trim-end → scene.trim」与「同值 → 空命令」；原 `trim-start` 拒绝用例保留（reason 仍含「场景块」） |
| `Timeline.test.tsx` 4 → 5 | 新增「未接 `onBlockMove` 无手柄 / 接了有 4 个」 |

## §4 判据与实测

| 命令 | 读数 |
| --- | --- |
| `pnpm --filter @repo/editor-ui build` | `build_exit=0` |
| `pnpm --filter @repo/editor-ui test` | `Tests 98 passed (98)`（95 → 98） |
| `pnpm --filter @repo/editor-ui typecheck` | `tc_exit=0` |
| `pnpm turbo run build typecheck test --force` | `32 successful`、`gate_exit=0`、21.5s |

组件用例的计数依据：`makeDoc(2, 500)` 下 L1 有 2 个场景块、L2 只展开选中场景的 1 个元素块；接 `onBlockMove` 后元素块各出 2 个手柄、场景块各出 1 个右缘手柄，合计 4。

## §5 五个坑

1. **手柄必须 `stopPropagation`**：手柄是块内子元素，不拦的话父块的 `beginSceneDrag` 会随后触发，把 `sceneTrim` 覆盖成 `sceneDrag`，表现是「捏着手柄拖，块整体换位」。
2. **`pointerup` 不在手柄上**：`setPointerCapture` 打在块本体，`pointerup` 只会派发到块的 `onPointerUp`。所以 trim 的收尾必须挂在块事件上，且按 `sceneTrim !== null` **优先**判断——顺序写反就会被 `finishSceneDrag` 抢先，发出 `mode: "move"`。
3. **不能复用 `beginDrag`**：`clampTiming` 的区间就是 `sceneBounds`（当前场景时长），想拉长会被夹回原长，想缩短则被吸附与 `startMs === originStartMs` 早退叠加。这一条与 T26-d 的坑（㉟）同源。
4. **`pxToMs` 不能算位移**（旧坑㊱）：缩短方向的 `deltaPx` 是负数，`Math.max(0, …)` 会把它夹成 0，形成「能拉长、不能缩短」的单边 bug。
5. **UI 会静默吃失败**：缩短场景时若某元素 `start` 已经落在新时长之外，或场景内有非 loop 音频越界，`scene.trim` 返回 `VALIDATION`，而 `applyDocCommands` 只返回布尔、不回显 message。用户看到的是「拖了没反应」。这是产品级缺口，归 `T44`（异常态与空态补齐）。

## §6 停手线

- 任何 exit != 0 停。
- 让场景 trim 进入 `beginDrag` / `applyDrag` 即越界（D2）。
- 手柄不 `stopPropagation` 即越界（D1 / 坑 1）。
- 开左缘场景 trim 即越界（§1）。

## §7 下一步

- **真机验收（人工，本轮第一次有 UI 入口）**：在 Edge 打开 editor，拖 L1「1. 封面」右缘 → 场景时长在底栏变化、画布元素 `timing` 被同步钳制；Cmd+Z 一步回到原时长。缩短到 4000ms 时 `t1`（0–5000）应被钳到 4000，缩短到 3000 时应被拒（`t1` 起点 0 合法但 `probe-visible-3000` 起点 0 也合法——注意第二个场景的元素起点，若提示「没反应」属于 §5 坑 5）。
- **L4 关键帧增删 UI**：`keyframe.add` / `remove` 命令齐了，L4 只有平移。加帧需要「取哪个 value」的交互定义（建议取前一帧值，即新增关键点后画面不变）。
- **`T44` 异常态与空态**：把 `applyDocCommands` 的失败原因透到 UI，是当前最明显的产品级缺口。
