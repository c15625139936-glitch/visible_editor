# 148 · `EXP-05` 第二、三坑：播放页缺 `.env.local`，以及我凭空断言了一个不存在的 `<canvas>`

- 日期：2026-12-18
- 起 cap `884537c`（docs 147）
- 结论：`T39-c3` 的判据被连续修了三次，每次都是**判据自己错**，产品一次没坏。这一刀的价值在于把"假红"逐层剥掉。

## 1 · 坑三：`apps/player/.env.local` 根本不存在

修好 e2e 钥匙后，真跑红在 `player-stage` 不可见。但这一次**不是瞎红**——v2 的诊断窗口把原文打了出来：

```
播放页打不开这份文档
缺少 VITE_SUPABASE_URL：播放页无法解析分享令牌
```

`apps/player` 没有 `.env.local`，`share-doc.ts:83` 直接返回 `{ok:false}`，App 走错误分支，`player-stage` 根本不渲染。

修：由 `supabase status -o env` 生成，名字要映射（`API_URL` → `VITE_SUPABASE_URL`，`ANON_KEY` → `VITE_SUPABASE_ANON_KEY`），**并且必须重启 5274 进程**——Vite 只在启动时读 `.env.local`。

**再次入档**：`curl :5274 → 200` 只证明 Vite 活着，不证明它能解析令牌。这条在 `T45-b` 已经记过一次（"端口 200 ≠ 服务就绪"），同一块石头第二次。

## 2 · 坑四：`<canvas>` 不存在，1280×720 是我编的

`.env.local` 补齐后，调试脚本的读数：

```
stage: {w:1248, h:566, display:"flex"}
stats: "mode=present t=0 scene=1/1 ... visible=2/2"
canvasCount: 0
```

`SceneRenderer.tsx` 是 **DOM 渲染**：`<div data-role="scene">` + 每个元素一个 `<div data-role="element">`。播放页里没有 `<canvas>`；这个项目的 canvas 是 640×360，不是 1280×720。初版那三条 `canvas` 断言，等于在断言一个产品从未有过的结构——失败信息自然长得像"页面没出来"。

改成断言**真实结构**：

| 判据 | 为什么是它 |
|---|---|
| `[data-role="scene"]` 可见 | 场景容器出现 = 画面出来（舞台在 doc 就绪前就存在，等它没意义） |
| 场景盒子非零 + 宽高比 16:9（容差 1%） | 证明按文档 canvas 建立，不是随手一块 div |
| `data-scene-id` 非空 | 证明它对应文档里的真场景 |
| `stats` 匹配 `scene=1/\d+` | 证明 doc 来自令牌解析，不是 fixture |

另外把"首帧"的计时点从"舞台可见"挪到"场景可见"——前者在 doc 就绪前就可能成立，计时会偏早。

## 3 · 三次补丁的叠法

`patches/146` → `patches/147` → `patches/148`，**顺序打**，每层都是增量。148 在"146+147 已打"的树上 `apply --check` 一遍过（`THREE_STEP_OK`）。

```sh
zsh <<'SH'
set +e
cd /Users/Zhuanz/Projects/visual-editor
GIT_SSH_COMMAND="ssh -i ~/.ssh/docs_sync_ed25519 -o StrictHostKeyChecking=no" git fetch -q origin main
git show "origin/main:docs/项目管理/patches/148/exp05-scene.patch" > /tmp/exp05-v3.patch
git apply --3way /tmp/exp05-v3.patch
grep -c 'data-role="scene"' e2e/exp05-share-publish.spec.ts   # 期望 ≥2
export E2E_EDITOR_URL=http://localhost:5273 E2E_PLAYER_URL=http://localhost:5274 E2E_HARNESS_URL=http://localhost:5175
echo "== 第 1 次 =="
E2E_EXTERNAL=1 CI=1 pnpm --filter @repo/e2e e2e exp05 --reporter=list 2>&1 | grep -E "首帧就绪|场景盒子|passed|failed|报错"
echo "== 第 2 次（稳态）=="
E2E_EXTERNAL=1 CI=1 pnpm --filter @repo/e2e e2e exp05 --reporter=list 2>&1 | grep -E "首帧就绪|场景盒子|passed|failed|报错"
SH
```

## 4 · 教训（写给下一刀的自己）

1. **判据只能断言产品真有的结构**。写 spec 时先在调试脚本里 `document.querySelector` 确认选择器存在，再落 pencil。凭空假设一个 `<canvas>` 花了三次往返。
2. **"元素不存在"和"元素不可见"必须分开报**。`toBeVisible` 把两者压成一句话，这也是我在 v2 加诊断窗口的原因——它救了一次（揪出 `.env.local`）。
3. **端口 200 什么都不证明**。要证明"能解析令牌"，必须真打一次 `?s=` 看到 `scene=`。
