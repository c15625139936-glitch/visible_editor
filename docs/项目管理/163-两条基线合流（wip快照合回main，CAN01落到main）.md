# 163 · 两条基线与 main 合流：wip 快照合回 main，`CAN-01` 落到 main

- 日期：2026-12-19
- 分支动作：`origin/wip/mac-worktree-20261219`（`17005bb`）→ **merge 进 `main`**（`b7db98d`，`--no-ff`，无冲突）
- 代码动作：`CAN-01` = `8671aa2`（160 + 161 两个补丁的内容合成一个提交）
- `main` 现 HEAD：`8671aa2`
- 门禁：`pnpm turbo run typecheck test build` = **32/32 successful**

## 1 · 为什么必须合

`origin/main` 长期停在旧世界：没有 `asset-thumb.ts`（T38-a 缩略图）、没有
`audio-track.ts`（T46 音轨导出）、`AssetsPanel.tsx` 是 295 行的音频版（现为 471 行的缩略图 +
遮罩浮层 + 两列栅格版）、顶栏没有「素材库」。这批代码只活在 Mac 工作树的未提交改动里，
`CAN-01` 的 160/161 两个补丁只能对着 `17005bb` 打。每拖一刀，补丁基线就多一层隐性依赖，
而 `main` 会持续落后——任何"对着 main 写"的改动都会在 Mac 上冲突。

## 2 · 怎么合的

```
git merge-base origin/main origin/wip/mac-worktree-20261219  → 471a8a2
git merge --no-ff origin/wip/mac-worktree-20261219           → 无冲突（docs 侧无人动过该分支的文件）
git apply patches/160/can01-asset-drop-v2.patch              → cleanly
git apply patches/161/can01-e2e-dragto-force.patch           → cleanly
```

相对合流前的 `419991e`，产品代码 **21 文件 +2339/−134**（含 `asset-thumb.ts` 148 行、
`audio-track.ts` 405 行、`exporter.ts` +196、`AssetsPanel.tsx` 重写）。

合成后 `main` 上同时具备：`apps/editor/src/asset-thumb.ts`、`apps/editor/src/asset-drop.ts`、
`e2e/can01-asset-drop.spec.ts`、`packages/renderer/src/export/audio-track.ts`。

## 3 · 合流后的实测读数（VM，`8671aa2`）

| 包 | 测试 |
| --- | --- |
| `@repo/editor` | **274 passed / 36 files**（与 Mac 上 e2e 通过时的读数一致） |
| `@repo/editor-ui` | 176 passed / 18 files |
| `@repo/editor-core` | 166 passed / 7 files |
| `@repo/renderer` | 129 passed / 14 files |
| `@repo/engine` | 88 passed / 7 files |
| `@repo/player` | 57 passed / 6 files |
| `@repo/data` | 81 passed / 149（68 skipped，无 `.env` 时集成用例整体跳过） |
| `@repo/element-spec` | 30 passed / 6 files |
| `@repo/schema` | 25 passed / 4 files |
| `@repo/ui` | 21 passed / 3 files |

合计 **1047** 条单元/组件测试通过；`pnpm turbo run typecheck test build` 32/32。
（日志里 `Cached: 31` 是同内容复用——合流后的树与 `/tmp/dk167` 里构建过的树内容等价。）

## 4 · 后续口径变更

**从这一刀起，所有补丁都以 `main` 为基线**，不再对 `wip/mac-worktree-20261219` 打。
`wip/mac-worktree-20261219` 已合入，保留只为追溯快照来源，不再接收提交。

## 5 · Mac 侧同步（一次性）

Mac 工作树里压着的正是这 64 文件改动，内容与 `main` 已一致，所以是"删重复副本"而不是"丢改动"：

```sh
cd /Users/Zhuanz/Projects/visual-editor
rm -f apps/editor/src/asset-drop.ts apps/editor/src/asset-drop.test.ts \
      apps/editor/src/canvas-drop.test.tsx e2e/can01-asset-drop.spec.ts
git fetch -q origin
git checkout -f main
git reset --hard origin/main
git log --oneline -3
```

`labs/` 是未跟踪目录、`main` 里没有，`checkout -f` 不会动它。
同步完 `pnpm-lock.yaml` 无变化（`pnpm install --frozen-lockfile` 在 VM 上通过），不必重装。
