# 34 · T14-a 文档 store 派发书（文档 store 与撤销栈）

> 批次 W1 · 角色 R2 · 包 `@repo/editor-core` · 前置 T03（已 merged）· 落地 `2da6cd6`

## §0 事实（动手前实测）

1. `T03` 已冻结 18 条命令形状（`commands.ts` 276 行），但 `applyCommand` / `invertCommand` **只有类型、没有实现**——注释明写「实现归 T26 / T27 / T14」。
2. `packages/editor-core/src` 只有 `commands.ts` + `index.ts`，无任何测试文件；`test` 脚本是 `vitest run --passWithNoTests`。
3. `packages/data` 是 supabase 数据层（api / autosave / draft / rows / result），**不是**文档 store，不能拿来当 store 用。
4. `apps/editor` 现在用 `useState(doc)` + `applyChanges` 持有文档，没有历史栈——撤销能力在应用层完全不存在。
5. `Doc` 是不可变值类型（`parseDoc` 产出、字段 `readonly`），改文档必须产出新对象——这是快照式撤销成立的前提。
6. `T26` 依赖 `T14`，台账验收是「命令单测 + 撤销一致」——说明 T26 需要 store 已有历史概念。

## §1 不改清单

- 不实现 `applyCommand` / `invertCommand`（归 T26 / T27）。
- 不动 `apps/editor`（宿主接线归 T14-b）。
- 不动 `packages/data` / `schema` / `engine`。
- store 不持有 selection / playhead / 缩放（命令表 D7 的会话态纪律同样适用）。

## §2 裁决

- **D1 快照式撤销，不推导逆命令**：`commit` 存 `{ label, before, after }` 三个引用。理由：推导逆需要每条命令的语义，而该语义正是 T26/T27 还没写的部分；此时推导必然与后续实现形成两套口径，且无法测。
- **D2 doc 不可变是前提**：store 不做深拷贝。`commit` 收到与当前**同引用**的 doc 直接返回，空提交不污染历史。
- **D3 双栈**：`undoStack` / `redoStack` 存同一 `HistoryEntry`；`undo` 把 entry 挪到 redo，`redo` 挪回。`commit` 清空 redo（丢弃分支）。
- **D4 上限 100**：`HISTORY_LIMIT = 100`，超限 `shift()` 丢最旧。100 是手感与内存的折中，`shift` 的 O(n) 在 n=100 可忽略。
- **D5 `replace` 与 `commit` 分开**：`replace` 换文档但不入历史（用于加载、外部同步、`?doc=` 导入），并清空 redo（历史基线已变）。
- **D6 `undo` / `redo` 返回 `Doc | null`**：调用方拿返回值即可同步 UI；空栈返回 null 且不通知。
- **D7 只交 editor-core**：`apps/editor` 仍用 `useState(doc)`，所以应用里暂时看不到撤销——这不是缺口，是 T14-b 的范围。

## §3 落地（`2da6cd6`，3 files / +233）

| 文件 | 内容 |
| --- | --- |
| `src/store.ts`（102） | `HISTORY_LIMIT` / `CommitInput` / `HistoryEntry` / `HistoryDepth` / `DocStore` / `createStore` |
| `src/store.test.ts`（新） | 12 条：初态、通知、空提交、取消订阅、undo/redo、空栈、连撤 20 步、redo 分支清空、上限、replace、reset |
| `src/index.ts`（+1） | `export * from "./store"` |

## §4 判据与实测

| 命令 | 读数 |
| --- | --- |
| `pnpm --filter @repo/editor-core typecheck` | `tc_exit=0` |
| `pnpm --filter @repo/editor-core test` | `Tests 12 passed (12)`、`test_exit=0`、198ms |
| `pnpm turbo run build typecheck test --force` | `32 successful, 32 total`、`gate_exit=0`、30.5s |

台账验收口径「连撤 20 步回到初始态」由 `store.test.ts` 同名用例直接覆盖：`title` 从 `t20` 一路回到 `t0`，`canUndo=false`、`redo=20`。

## §5 两个坑

1. **`undo` 必须返回 doc 而不是 boolean**：返回 boolean 时调用方还得再 `getDoc()`，两次读之间若有并发提交就会拿到错版本。返回值即快照，一步到位。
2. **`HISTORY_LIMIT` 与「20 步」不是一回事**：验收只要 20 步，上限设 100 是留余量；上限生效后 `undo` 到底会停在「第 N-100 步之前」。这不是 bug，但要写明，否则以后会被当成「撤销丢了」。

## §6 停手线

- 任何 exit != 0 停。
- `store.ts` 里出现 `applyCommand` / `invertCommand` 调用即越界（语义归 T26/T27）。
- store 状态里出现 selection / playhead / pxPerMs 即越界（会话态不进 store）。

## §7 下一步

- `T14-b`：`apps/editor/src/app-provider.tsx` 换 `createStore`，`applyChanges` → `store.commit({ doc: next, label })`；加 Cmd/Ctrl+Z 与 Shift+Cmd/Ctrl+Z。判据：撤销后画布回到上一步、可重做。
- 之后 `T15`（选中 / 层级 / 编组命令）、`T16`（几何命令与吸附）、`T26`（时间轴四条命令）可并行展开，都依赖本刀的类型底座。
