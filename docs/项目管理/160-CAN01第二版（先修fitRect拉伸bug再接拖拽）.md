# 160 · `CAN-01` 第二版：先修 `fitRect` 的拉伸 bug，再接拖拽

- 日期：2026-12-19
- 补丁：`patches/160/can01-asset-drop-v2.patch`（9 文件，+927/−39；**基线与 159 不同**，见 §1）
- 基线：`17005bb`（`wip/mac-worktree-20261219` 快照），`git apply --check` 通过
- 门禁：`turbo run typecheck test build` = **32/32**；`@repo/editor` **253 → 274 passed**（34 → 36 files）
- 状态：`CAN-01` → **未验证**，等 Mac 上跑 `can01-asset-drop`

## 1 · 为什么 159 打不上：main 里没有这批代码

159 是对着 `origin/main` 写的。实际打补丁时三个文件冲突，`git apply --check` 在 VM 上明明过了。
查下去发现两边不是同一棵树：

| | `origin/main` | 你 Mac 的工作树 |
|---|---|---|
| HEAD | `b33d914`（docs 159） | `471a8a2`（docs 140）+ 未提交改动 |
| `packages/renderer/src/export/audio-track.ts`（T46 音轨） | **不存在** | 存在（405 行） |
| `apps/editor/src/asset-thumb.ts`（T38-a 缩略图） | **不存在** | 存在（148 行） |
| `AssetsPanel.tsx` | 295 行，只列音频 | 471 行，缩略图 + 遮罩浮层 + 栅格 |

也就是：`T38-a`（缩略图）、`T46`（音轨导出）、`CAN-01b` 的浮层化等**一批产品代码只活在你的工作树里**，
从没进过 main。我这边所有"对 main 打补丁"的动作，都在这批代码的**上一版**上做，冲突是必然的。

处理：把工作树固化成 `wip/mac-worktree-20261219`（`17005bb`，不含 `labs/`）推到远端，159 废弃，
`CAN-01` 在这个分支上重做。**main 缺产品代码这件事需要你拍板怎么补**（合分支 / 继续按补丁走），
我没动 main。

## 2 · 顺手挖出一个真 bug：`fitRect` 在非正方形画布上会拉伸

`CAN-01` 要求"不拉伸"。你树里已经有「插入画布」按钮，走 `planMediaInsertion` → `fitRect`，
看起来就是这个能力。但我按像素把它的输出换算出来后，结果是错的：

`fitRect` 用的是"相对值当宽高"：

```
width  = 0.8
height = 0.8 × canvasAspect / assetAspect
```

问题在 `height` 的**口径**：`toPixelRect` 里 `height` 是 `height × canvas.width`（尺寸只按画布宽取等比），
所以相对值的 `height` 根本不是"占画布高的比例"。拿它跟 `ratio`（占画布宽的比例）比大小、比 0.8 的上限，
比的两边不是同一个量。后果（1920×1080 画布 + 16:9 素材）：

```
fitRect → width=0.8, height=0.8
toPixelRect → 1536 × 1536 px   ← 16:9 的图被拉成正方形，还溢出画布底边（1080）
```

原测试为什么没挡住：它只断言相对数字（`height = 0.8`，"铺满 80% 框"），
没有任何一步把相对值换回像素去比宽高比。**相对值看起来对，像素上早就拉伸了。**

改法：全程在像素里算，最后才换成 0–1。

```
frameW = ratio·canvasW, frameH = ratio·canvasH
s = min(frameW/aw, frameH/ah, canvasW/ah)     ← 第三项见下
W = aw·s, H = ah·s
width = W/canvasW, height = H/canvasW
x = (canvasW−W)/2/canvasW, y = (canvasH−H)/2/canvasH
```

第三项 `canvasW/ah` 是 schema 逼出来的：`Transform.height` 上限是 1，而 `height` 按画布宽归一化，
所以**像素高度不能超过画布宽**。竖画布（1080×1920）放 9:16 素材，只按 80% 框算会得到
`height = 1536/1080 = 1.42`，一提交就被 schema 拒。把这条一起塞进 `min`，算出来的框才存得下。

测试改成**像素判据**（`fitRect` 的四个用例 + 一组"任意画布比例都不拉伸"的矩阵：4 种画布 × 3 种素材，
断言像素宽高比恒等于素材宽高比、且不越界、且 `width/height ≤ 1`）。

## 3 · `CAN-01` 的实际改动：拖拽只是"另一个入口"，几何不重算

第一版我还写了 `planImageDrop`（contain 铺满画布）和 `buildImageElement`——**这版删了**。
理由是它会造出第二套几何：同一个素材点「插入画布」是 80% 装框，拖进去是铺满画布，
用户没法解释谁对。现在拖拽只负责"是哪条素材"，几何一律交给 `planMediaInsertion`。

| 文件 | 改了什么 |
|---|---|
| `asset-drop.ts`（新，68 行） | 只做载荷编解码：自定义 MIME `application/x-visual-editor-asset` + JSON；坏数据一律 `null` 不抛 |
| `AssetsPanel.tsx` | 图片/视频卡片 `draggable`，`dragstart` 写载荷；**拖动中让遮罩穿透** |
| `CanvasArea.tsx` | 接 `dragover/drop`：解码 → `assets.url` → `planMediaInsertion` → 一条 `element.add` → 选中 |

两个非显然的点：

**① 浮层必须穿透。** 素材库现在是 `position: fixed; inset: 0` 的模态浮层（271 行那段注释记着你踩过的坑），
画布在它**下面**。不特殊处理的话，`drop` 永远落在遮罩上，画布一次也收不到。所以：`dragstart` 时给遮罩挂
`pointer-events: none` 并把底色收掉（用户能看见画布），`dragend`/`drop` 复原；两个事件都听——
拖到一半按 Esc 取消时只有 `dragend` 会来，只听 `drop` 会让浮层一直穿透。

**② 只认自家 MIME。** 从桌面拖一个 png 进来拿到的是裸 `File`，没有素材 id，写进 doc 的 `src` 只能是
`blob:` 临时地址（刷新即失效）。只认 `application/x-visual-editor-asset`，等于"只有库里已有的素材能拖进来"，
`src` 永远是长期公开地址。

## 4 · e2e：`storage_path` 只能逐字等于 `{project_id}/{id}/{file_name}`

首跑 400 的原因在这：`0001_init.sql` 有 `constraint assets_path_consistent check (storage_path = project_id::text || '/' || id::text || '/' || file_name)`。
我写的 `file_name = can01-3000x2000.png` 但 `storage_path` 拼成了 `…/can01-drag.png` —— check 违例，PostgREST 回 400。
现在两者用同一个变量，并把响应体打进失败消息（下次 400 直接看到库说了什么）。

判据按修好的 `fitRect` 重算（画布 640×360、图 3000×2000）：

| 层 | 断言 |
|---|---|
| ① 几何 | 命中层 **432×288** @ **(104, 36)**；宽高均 ≤ 画布（80% 框 = 512×288，按高适配 scale=288/2000=0.144） |
| ② 不拉伸 | `width / height == 1.5`（1e-6） |
| ③ 落库 | REST 读 `docs.payload`：恰 1 个 `image`、`fit=contain`、`h/w == 2/3`、`width=432/640`、`height=288/640`、`timing.duration=3000` |

## 5 · 在 Mac 上跑（整块复制）

工作树现在等于 `17005bb`（干净），补丁打在它上面。

```sh
cd /Users/Zhuanz/Projects/visual-editor
GIT_SSH_COMMAND="ssh -i ~/.ssh/docs_sync_ed25519 -o StrictHostKeyChecking=no" git fetch -q origin main
git show "origin/main:docs/项目管理/patches/160/can01-asset-drop-v2.patch" > /tmp/can01-v2.patch
git apply --3way /tmp/can01-v2.patch
E2E_EXTERNAL=1 CI=1 E2E_EDITOR_URL=http://localhost:5273 E2E_PLAYER_URL=http://localhost:5274 E2E_HARNESS_URL=http://localhost:5175 \
  pnpm --filter @repo/e2e e2e can01-asset-drop --reporter=list --retries=0 2>&1 | tail -30
```

期望：

```
[CAN-01 读数] 命中层 432×288 @ (104, 36)，画布 640×360
[CAN-01 读数] doc.transform w=0.675000 h=0.450000 → h/w=0.666667（3:2 = 0.666667）
1 passed
```

手工看一眼更直接：打开素材库，拖一张图片到画布——拖动时遮罩应该变透明、露出画布，
松手后图片落在中间偏上的 80% 框里，**不是被拉成横条**（这正是 `fitRect` 修的那个 bug）。

## 6 · 下一刀

绿了 `CAN-01` 置 merged，`T39-d` 还剩 `CAN-08` / `TML-03` / `TML-10`。
另外待你拍板：`wip/mac-worktree-20261219` 要不要合回 `main`——不合的话，以后每一刀都得对着这个分支写补丁，
而 `main` 会一直是"少了 T38-a / T46 的旧世界"。
