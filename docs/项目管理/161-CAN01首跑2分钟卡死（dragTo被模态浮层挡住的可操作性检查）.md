# 161 · `CAN-01` 首跑 2.0m 卡死：`dragTo` 的可操作性检查和模态浮层互相等

- 日期：2026-12-19
- 补丁：`patches/161/can01-e2e-dragto-force.patch`（1 文件 `e2e/can01-asset-drop.spec.ts`，+62/−4；打在 `17005bb` + 160 之上）
- `@repo/e2e` typecheck 通过
- 状态：`CAN-01` → **未验证**，等重跑

## 1 · 现场

160 补丁 9 个文件全部 `Applied … cleanly`，然后：

```
✘ 1 [chromium] › can01-asset-drop.spec.ts:89 › CAN-01 拖入 3000×2000 图片 (2.0m)
Test timeout of 120000ms exceeded.
```

**没有任何断言失败**，`fixture` 也不是 400（那是 160 修掉的那个）。120000ms 是 `test.setTimeout` 的值，
也就是"某一步一直没回来"。而 Playwright 只报"超时"，不报卡在哪个 `await`。

## 2 · 卡在哪：`row.dragTo(canvas)`

Playwright 的 `dragTo` 在动手**之前**先做可操作性检查：落点处最上层元素必须是目标元素。
素材库现在是 `fixed; inset: 0` 的模态浮层，画布在它下面——检查时遮罩还没穿透（穿透是
`dragstart` 的处理器里才做的），于是它判定"画布被遮住"，一直重试到用例超时。

这是**判据的问法**问题，不是产品问题：给真人操作时，`mousedown` 落在卡片上 → 浏览器发起拖动 →
我们的 `dragstart` 把遮罩设成 `pointer-events: none` → 画布这时才露出来 → `drop` 落上去。
Playwright 的检查跑在这条链的前面，所以它永远等不到一个"本来就该在拖动中才出现"的状态。

## 3 · 改法

1. `dragTo(canvas, { force: true, timeout: 20_000 })` —— 跳过可操作性检查，手势本身照旧是真鼠标事件；
   加 `try/catch`，免得它自己抛错把整条用例变成"另一个 120 秒"。
2. 保留合成 `DataTransfer` 兜底（160 已有）：无头 Chromium 里 CDP 合成鼠标事件不一定会真的发起
   HTML5 拖动，`dragstart` 可能压根不触发；兜底走同一条 DOM 路径（卡片写载荷、画布处理 `drop`），
   并用 `dt.getData(mime) === ""` 反证载荷确实写进去了。
3. 加**阶段日志**（`[CAN-01] stage=goto +12ms` 这种）。这次是靠读代码猜出卡在 `dragTo`，下次不该再猜：
   超时的时候最后一行 stage 就是答案。
4. 各 `await` 补显式 timeout（`goto` 30s、`assets-open` 15s、`dragTo` 20s），让"卡住"变成"哪一步失败"。

## 4 · 重跑

```sh
cd /Users/Zhuanz/Projects/visual-editor
GIT_SSH_COMMAND="ssh -i ~/.ssh/docs_sync_ed25519 -o StrictHostKeyChecking=no" git fetch -q origin main
git show "origin/main:docs/项目管理/patches/161/can01-e2e-dragto-force.patch" > /tmp/can01-v3.patch
git apply --3way /tmp/can01-v3.patch
E2E_EXTERNAL=1 CI=1 E2E_EDITOR_URL=http://localhost:5273 E2E_PLAYER_URL=http://localhost:5274 E2E_HARNESS_URL=http://localhost:5175 \
  pnpm --filter @repo/e2e e2e can01-asset-drop --reporter=list --retries=0 2>&1 | tail -40
```

期望看到（阶段日志按顺序，`+Nms` 是步耗）：

```
[CAN-01] stage=goto +0ms
[CAN-01] stage=panel-open +…ms
[CAN-01] stage=drag-start +…ms
[CAN-01] stage=drag-done +…ms          ← 或 fallback-synthetic
[CAN-01] stage=assert-geometry +…ms
[CAN-01] 读数 命中层 432×288 @ (104, 36)，画布 640×360
[CAN-01] stage=assert-persisted +…ms
[CAN-01] 读数 doc.transform w=0.675000 h=0.450000 → h/w=0.666667
1 passed
```

如果仍红：把 `[CAN-01]` 开头的行整段贴回来——`stage` 停在哪个名字上，就知道该看哪一段。
