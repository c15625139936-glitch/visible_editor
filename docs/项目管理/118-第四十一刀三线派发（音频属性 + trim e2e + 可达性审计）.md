# 118 · 第四十一刀三线派发（`TML-10b2` 音频属性 / `TML-10c2` trim e2e / 可达性审计）

- 日期：2026-12-17
- 起 cap：`f8624c6`（docs 117，产品 main `6204c3e`）
- 三线：A（主仓 `visual-editor`，代码）/ B（`ve-r1`，e2e）/ C（VM，只读审计）

## 0 · 先订正我自己的一条错判

`TML-10c` 派发时我写过"`timeline-trim` 手柄只发给场景块，所以元素/音频的 trim 手势未开"，并把它写进了 docs 116、docs 117 第 5 节，还在 `e2e/tml10c-audio.spec.ts` 文件头当作"已知边界"。

**这条是错的。** `Timeline.tsx` 里紧挨着场景手柄还有一段：

```tsx
{draggable && widthPx >= TRIM_MIN_BLOCK_PX ? (
  <>
    <span data-role="timeline-trim" data-edge="start" ... onPointerDown={(e) => beginDrag(e, block, "trim-start")} />
    <span data-role="timeline-trim" data-edge="end" ... onPointerDown={(e) => beginDrag(e, block, "trim-end")} />
  </>
) : null}
```

`draggable` 对所有非场景块成立（元素、音频），所以**左右缘手柄一直都在**，`audio.trim` / trim-start / `element.patch timing.duration` 全都有真指针路径。错的只是我当时只 grep 到场景那一段就下了结论——而 `Timeline.test.tsx` 里那条 "wired 时 `timeline-trim` 计数 = 4" 的断言**包括了元素块的 2 个手柄**，我连自己项目里的现成反证都没去核。

纠正动作：docs 117 §5 的结论作废（以本文为准）；`tml10c-audio.spec.ts` 头部那段注释在 B 线一并改写。

这条错判的教训值得单独记：**"某功能没有入口"这类判断，只能靠"搜完整构造函数"或"跑一条反证用例"得出，不能靠一次局部 grep 的印象。**

## 1 · C 线（本刀先做完）：26 条 kind 的 UI 可达性审计

方法：在 `apps/editor/src` 与 `packages/editor-ui/src` 的非测试源码里逐条搜 `"<kind>"` 字面量（命令构造函数所在处）。结果：

| 有 UI 入口（11） | 无 UI 入口（15） |
|---|---|
| `scene.add`（模板插入）、`scene.move`、`scene.trim`、`element.reorder`（顶栏层级）、`element.transform`（画布拖动）、`element.patch`（Inspector / 时间轴）、`keyframe.add/remove/move/setValue/setEasing`、`audio.remove/move/trim/patch` | `canvas.set`、`scene.remove`、`scene.split`、`scene.rename`、`scene.duplicate`、`element.add`、`element.remove`、`element.flags`、`animation.add`、`animation.remove`、`audio.add`，以及 `element.patch` 之外的零散路径 |

口径说明：本表只统计"**界面上有手势/按钮能直接发出这条命令**"，不含"命令层已实现且有单测"。据此三条结论：

1. `audio.add` 仍无入口（要先选素材 → `CAN-01`），这与上一刀的判断一致，**且现在是唯一一条"编辑侧有命令、无入口"的音频命令**；
2. `animation.add` 无独立入口，但它是 `keyframe.add` 的前置（加帧时自动建轨/失败提示）——属于"隐式入口"，不算缺口；
3. 真正值得排期的缺口是 `canvas.set`（画布尺寸只读）、`element.add/remove`（有无垃圾篓替代？`trash` 走的是删除还是 `element.remove`，需下一刀核实）、`scene.rename/duplicate/remove`。

## 2 · A 线（主仓）：`TML-10b2` 音频属性面板

`docs/项目管理/patches/118/tml10b2.patch`（6 文件 +288/−6，VM 实测门禁全绿）。

- `editor-ui`：`audioPatchCommand(doc, {sceneId,audioId}, path, value)` —— 只开放 `volume / loop / fadeIn / fadeOut`（`src` 归素材库），值域先拦一次（音量 0–1、淡入淡出不超场景时长），同值返回空命令；`Timeline` 新增 `onAudioSelect`（单击音频块 → 选中），**置于场景选中之前**，因为音频不属于任何元素。
- `apps/editor`：`app-provider` 加 `selectedAudioId` + `selectAudio`，并加"cue 被删/换场景即清空"的清理 effect；`TimelineBar` 接线；`InspectorPanel` 新增音频区（音量数字框 / 循环开关 / 淡入 / 淡出 + 取消选中），全部走 `audio.patch`，一次改动一条命令。
- 读数：`editor-ui` **171 → 176**（+5 条 `audioPatchCommand` 用例）；`turbo run build typecheck test --force` **32 tasks / 0 cached / 全绿**。

一个实现细节值得一提：`selectedAudio` 在 provider 里存 `{sceneId, audioId}` 而不是整条 cue——持有副本会在 cue 被拖动后让右栏显示旧值（时间轴块是 doc 的投影，右栏也得是投影）。

## 3 · B 线（`ve-r1`）：`TML-10c2` trim 手势 e2e

`docs/项目管理/patches/118/tml10c2.patch`（`e2e/tml10c2-trim.spec.ts` +167，改写 `tml10c-audio.spec.ts` 头部注释 −8/+8）。三条：

1. **音频右缘 trim-end**：右缘 +40px → 宽度变大、起点不动 → `Ctrl+z` 回原宽；无 `command-error`；
2. **音频左缘 trim-start**：左缘 +40px → 起点后移且变窄 → **一次 `Ctrl+z` 必须把两条命令一起还原**（这是本刀最关键的断言：`audio.move` + `audio.trim` 若被逐条 commit，一次撤销只回一半）；
3. **元素右缘 trim-end**：`element.patch timing.duration` 第一次被 e2e 触达。

注意：三处都刻意让"拖长"不越场景末尾（元素 `timing` 是 0.5–2.5s、场景 6s），否则命令层会正确拒绝，红的是用例而不是产品。

## 4 · 执行顺序（并行）

| 终端 | 检出 | 动作 |
|---|---|---|
| 主仓 `visual-editor` | `feat/tml10b2` | apply A 补丁 → 门禁 → 提交推送 |
| `ve-r1` | `feat/tml10c2` | apply B 补丁 → `e2e` typecheck → 跑 `tml10c2-trim`（`E2E_EXTERNAL=1 E2E_EDITOR_URL=5273`）→ 提交推送 |
| `ve-r2` | — | 只有合并时才用；A/B 各自门禁过再合，**不三终端同推 main** |

B 线的 e2e 跑在 ve-r2 的 5273 上（当前 main 已含音频映射与 trim 手柄），所以 B **不必等 A 合入**——这正是把它从"改代码"降成"补测试"之后换来的并行空间。

冲突面：A 改 `Timeline.tsx`（props + onClick 分支）、B 只改 `e2e/`，两者文件不相交；即便把 A 的 `onAudioSelect` 与 trim 手柄放在同一文件，hunk 也不相邻（VM 已验证 A→B 顺序 `git apply` 干净）。
