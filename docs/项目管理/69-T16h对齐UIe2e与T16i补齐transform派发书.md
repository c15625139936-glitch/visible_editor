# 69 · T16-h 对齐 UI e2e + T16-i 补齐 `element.transform` 派发书

> 归属：W1 / R2（`T16` 第九刀：给对齐 UI 补护栏，顺带挖出并修掉一个「契约有、实现无」的静默失败）
> 分支：`feat/t16h-align-e2e`
> 产品提交：`91ea643`（实现补齐）+ `7c9b858`（e2e）→ 合刀 `0e5323e`
> 前置：`T16-f`（顶栏 8 按钮）、`T26-a`（`applyCommand` 层）

## §0 派发时的事实

1. `T16-f` 落了 8 个按钮，但**全仓没有一条断言 TopBar**，也没有 e2e 点过 `ui-align-*`——按钮是否真能改文档，零证据。
2. `T16-f` 的 D3 是「N 条 `element.transform` + 一次 `applyDocCommands`」，前提是 `element.transform` **已实现**。
3. 事实是这个前提不成立：`element.transform` 在 `CommandKind`（19 条）与 `COMMAND_KINDS` 里都有，`ElementTransformCommand` 类型也定义好了，但 `applyCommand` 的分派里**没有这个 case**，`IMPLEMENTED_KINDS`（12 条）也不含它 → 落到 `default` 分支返回 `VALIDATION：命令尚未实现（T26-b / T27）`。
4. 失败是**静默的**：`applyDocCommands` 全成功才 commit，任一条失败就 `setCommandError` 并 `return false`；UI 只在 `App.tsx` 顶部出现一句 `command-error`（`data-role="command-error"`），元素一动不动，无抛错、无控制台日志。
5. 撤销走 `app-provider` 的全局快捷键：`metaKey || ctrlKey` + `z`，`preventDefault` 后 `store.undo()`；Shift 改 `redo`。

## §1 本刀不改的东西

- 不新增命令 kind（`COMMAND_KINDS` / `CommandKind` 一律不动，本刀只是**补已有 kind 的实现**）。
- 不改 `T16-f` 的 `align-actions.ts` 与 `TopBar.tsx`（UI 侧零改动，命令发得对，是实现层缺分支）。
- 不改 `patchFields` / `applyChanges` 的单元素路径，不改 resize / rotate 的落库方式（仍走 `element.patch`）。
- 不改 schema、不改 `Scene.safeParse` 兜底口径。
- 不做分布（`n>=3`）的 e2e——fixture 单场景只有 2 个元素。

## §2 决策

- **D1 补实现，不绕道**：给 `apply.ts` 加 `applyElementTransform` + 分派 case + `IMPLEMENTED_KINDS` 追加，而不是把 `handleAlign` 改成 N 条 `element.patch`。理由：`element.transform` 是契约里**本就有**的命令，缺实现是欠账；继续绕道会让「同一状态两条写路」长期并存，且 resize / rotate 将来也无处统一。
- **D2 校验口径显式写在实现层**：四值必须 `Number.isFinite`、必须落 0–1、`w/h > 0`。schema 的兜底只管结构，挡不住「零宽高」这种合法结构但视觉消失的输入；显式挡掉并返回 `VALIDATION`。
- **D3 落库结构与 `element.patch` 同口径**：`{ ...element, transform: { ...element.transform, x, y, width: w, h } }`，`width/height` 由命令的 `w/h` 映射过来（命令层四值是 `w/h`，doc 层字段是 `width/height`），未触字段与动画轨引用全部保留（结构共享）。
- **D4 `invertCommand` 同步加分支**：返回同 kind、`transform` 取 `docBefore` 里的旧四值。撤销运行时不走这条（`T14-a` D1 走快照对），但「逆后再 apply 回到原状」是契约验收项。
- **D5 e2e 要打三个读数，不只断言终态**：`before`（gap 125.27）/`after`（gap 0）/`undo`（回到 446.87）。只断言终态的话，「按钮没点动」与「命令被拒」在读数上无法区分——上一轮就是靠「after 与 before 完全相等」才判定「命令没生效」而不是「用例写错」。
- **D6 合刀必须在 `main` 上做**：本轮先在 `feat/t16h-align-e2e` 上跑 `git merge --no-ff feat/t16h-align-e2e`，得到 `Already up to date`，随后 `git push origin main` 被拒（本地 main 落后）。正解是 `git checkout main` → `git merge --ff-only origin/main` → `git merge --no-ff <分支>` → `git push`。

## §3 落地内容

| 文件 | 改动 |
| --- | --- |
| `packages/editor-core/src/apply.ts`（+37 行） | `applyElementTransform`（场景/元素 `NOT_FOUND`，四值有限 + 0–1 + 宽高 > 0 的 `VALIDATION`，结构共享落库）；`IMPLEMENTED_KINDS` 加 `element.transform`（**12 → 13**）；`applyCommand` 加 case；`invertCommand` 加同 kind 逆命令 |
| `packages/editor-core/src/apply.test.ts`（+63 行） | `toHaveLength(12)` → **13**；新增 4 条：四值落库且动画轨引用不变、元素/场景不存在 `NOT_FOUND`、越界与零宽高 `VALIDATION`、逆命令回到原 transform |
| `e2e/t16f-align.spec.ts`（新增，2 条） | 护栏：0 个 / 1 个选中时 8 个按钮全 `disabled`，2 个选中才放开对齐 6 个、分布 2 个仍 `disabled`；行为：Shift 加选 `t1`+`s1` → 点 `ui-align-left` → 两元素左边缘齐平 → `Control+z` 一次同时还原 |

## §4 判据

1. `pnpm --filter @repo/editor-core test` → **79 passed / 4 files**（75 → 79）；`typecheck` → **0**；`build` → **0**。
2. `pnpm --filter @repo/editor typecheck` → **0**（**必须先 build `editor-core`**，`apps/editor` 读 `dist`）。
3. `CI=1 pnpm --filter @repo/e2e e2e t16f-align` → **2 passed**（6.8s / 11.5s），读数 `before t1.left=321.60 s1.left=446.87 gap=125.27` → `after t1.left=321.60 s1.left=321.60` → `undo t1.left=321.60 s1.left=446.87`。
4. 合刀 `0e5323e`：门禁 **32 tasks / 1m14.805s**；全量 e2e **26 passed / 1.1m**（24 → 26）；`supabase_http=200`。

## §5 坑

1. **「契约有 kind、实现层没分支」是静默失败**：`applyDocCommands` 返回 `false` 只写一条 `commandError`，元素不动、无异常、无日志。识别方式只有两种：看 `App.tsx` 的 `data-role="command-error"`，或者**断言文档真的变了**（本轮 e2e 的 `after` 读数）。这类缺口纯单测抓不到——`planAlign` 的 6 条全绿，因为纯函数层永远算得对，缺的是一公里外的分派。
2. **`IMPLEMENTED_KINDS` 的计数断言是硬编码 12**：`apply.test.ts` 里 `expect(IMPLEMENTED_KINDS).toHaveLength(12)`，补实现必须同步改 13，否则第一条用例就红——和 `canvas.test.tsx` 的目录计数、`strokes()` 的 9 条是同一类「硬编码计数门禁」。
3. **schema 兜底不等于语义合法**：`w = 0` 结构上完全合法，会通过 `Scene.safeParse`，但元素在画布上直接消失。凡「四值」类命令都要在实现层显式挡 `<= 0`。
4. **命令层与文档层字段名不同**：命令 `Transform` 是 `{x,y,w,h}`，doc 的 `element.transform` 是 `{x,y,width,height}`。映射写反不会报类型错（都是 number），只会在画布上表现为「尺寸没变」。
5. **合刀在分支上执行会静默空转**：`git merge --no-ff <自己所在分支>` 返回 `Already up to date`，退出码 0，看起来像成功；随后 push 才暴露。合刀前先 `git rev-parse --abbrev-ref HEAD` 确认是 `main`。
6. **`Control+z` 在本机 Chromium 有效**：全局监听的判定是 `event.altKey || !(metaKey || ctrlKey)` 就 return，再判 `z/Z`。e2e 用 `page.keyboard.press("Control+z")` 即可命中；`Meta+z` 在 mac 真机走 metaKey 分支，两者都不要写成 `Shift`。
7. **容差 1.5 px 够用**：`planAlign` 在画布 px 空间算、再折回相对值，落库后渲染的偏差只来自 CSS 缩放取整；本轮实测两元素 left 完全相等（321.60 / 321.60）。

## §6 停手线

- 不新增命令 kind。
- 不改 `align-actions.ts` / `TopBar.tsx`。
- 不改 resize / rotate 的 `element.patch` 落库方式。
- 不做分布（3 元素）e2e，不在 fixture 里加第三个元素。
- 不做 `element.transform` 的批量语义（一次多元素），批量仍由调用方循环发命令。

## §7 下一步

1. **分布 e2e**：fixture 加第三个元素（或换 `scene-2` 的 `t2` + `probe-visible-3000`）后再验 `n>=3` 才放开、等间隙成立。
2. **resize / rotate 改走 `element.transform`**：现在它们一条拖动发 2–4 条 `element.patch`，有了整块命令后可以收成一条，历史栈语义也更干净。
3. **`command-error` 的可观测性**：目前 failure 只是一句提示，建议加 `data-error-kind` 之外再暴露「哪条命令、哪个元素」，否则静默失败仍要靠 e2e 反向发现。
4. **`T16` 一家人进命令表**：`element.transform` 已补齐，align / distribute / snap / group 仍只有 UI 与纯几何层。
