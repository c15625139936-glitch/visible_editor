# 82 · e2e URL 可覆盖 + 分布方向 locked 派发书

**本刀两件事合在一起**：① e2e 站点来源改成环境变量可覆盖（基建，解锁多 worktree 并行跑 e2e）；② `T16-c5` 补分布方向上的 `locked` 护栏（`T16-c4` 同一处过滤器的第二个入口）。

**结果**：`205e580` → 合刀 `cc6afcd`；单跑 `2 passed / 5.7s`，全量 **`37 passed / 28.5s`**（35 + 2）；覆盖机制负向验证通过。

## D1 · 三件事必须一起改，否则覆盖是空壳

原始状态是三处独立写死：

| 位置 | 问题 |
| --- | --- |
| `e2e/playwright.config.ts` | `EDITOR_URL` / `HARNESS_URL` / `PLAYER_URL` 是模块常量，同时供 `baseURL` 与 `webServer.url` 用 |
| 7 个 spec | `canvas-clip`、`exp-export`、`frame-parity`、`player-playback`、`t28-timeline`、`t29-interaction`、`x07-render-to-canvas` **各自硬编码** `localhost:5174/5175` |
| `webServer` | 三条 `command` 起的是**默认端口**的服务，`url` 只是健康检查 |

只改第 1 处，spec 里的 `PLAYER_URL` 仍指向 5174；只改前两处，`webServer` 还会去起 5173 并等到 120s 超时。所以三处一起动。

改造后 `e2e/env.ts` 是唯一来源：

```ts
export const EDITOR_URL = process.env["E2E_EDITOR_URL"] ?? "http://localhost:5173";
export const PLAYER_URL = process.env["E2E_PLAYER_URL"] ?? "http://localhost:5174";
export const HARNESS_URL = process.env["E2E_HARNESS_URL"] ?? "http://localhost:5175";
export const FRAME_HARNESS_URL = `${HARNESS_URL}/fixtures/frame-harness.html`;      // 三条 harness 同挂一个静态根
export const TIMELINE_HARNESS_URL = `${HARNESS_URL}/fixtures/timeline-harness.html`;
export const INTERACTION_HARNESS_URL = `${HARNESS_URL}/fixtures/interaction-harness.html`;
export const EXTERNAL_SERVERS = process.env["E2E_EXTERNAL"] === "1";
```

`tsconfig.base.json` 里 `allowImportingTsExtensions: true` + `noEmit: true`，所以本地 import 用 `"./env.ts"` 带扩展名，与 `apps/editor` 的既有写法一致。

## D2 · `E2E_EXTERNAL` 不是一个可选项

```ts
webServer: EXTERNAL_SERVERS ? [] : [ … ]
```

覆盖 URL 时**必须**同时关掉 `webServer`：`webServer.command` 只会拉起默认端口的服务，拉起来的 5173 与覆盖后的 URL 对不上，健康检查永远等不到——表现为「卡满 120s 后超时」，而不是一个明确报错。所以「覆盖」与「跳过」是同一件事，不能拆成两个开关。

## D3 · 机制验证用负向用例，比正向挂 5273 更省

正向验证要在 `ve-r2` 起三条服务再跑，成本高。负向验证只要把 URL 指向死端口：

```
E2E_EXTERNAL=1 E2E_EDITOR_URL=http://127.0.0.1:5999 … CI=1 pnpm --filter @repo/e2e e2e t16c5
```

实测输出（**这是唯一可接受的失败形态**）：

```
Error: page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:5999/?doc=eyJ2ZXJzaW9uIjox…
```

它同时证明三件事：环境变量被读到、`baseURL` 跟着变了、`webServer` 没有被拉起（否则会先去起 5173）。**如果这条跑出 `passed`，才是坏消息**——说明覆盖没生效，测试打到 5173 上去了。

## D4 · `T16-c5` 为什么必须锁 `a` 而不是锁 `b`

这是本刀最容易写错的地方。两种锁法在「锁定不接收位移」这条规则下表现完全不同：

| 锁谁 | `distributePositions` 的计划 | 过滤 locked 后的实际结果 |
| --- | --- | --- |
| 锁中间 `b` | `a=128`、`b=544`、`c=960` | `a`、`c` 的新坐标与旧坐标**完全相同**（`first` 固定、`span` 由 `last` 决定）→ **一个像素都不动** |
| 锁第一个 `a` | 同上 | `b` 从 `576` 被拉到 `544`（屏幕 `−17.40`），`a`、`c` 不动 |

锁 `b` 会得到一个「什么都没发生却通过」的假绿用例。锁 `a` 才有唯一可观察的位移，且 `a` 本身既是 `first` 基准也不该被挪，一条用例同时验了三件事：锁定元素不动、锁定元素仍作基准、其余元素照常分布。

手算（canvas px，`toPixelRect` 双基准，`height = h·W`）：

- 横向：`a=128..384`、`b=576..832`、`c=960..1216`；`span = 1216-128 = 1088`，`sum(width) = 768`，`gap = 160` → `b` 计划 `544`
- 纵向：`a=144..272`、`b=288..416`、`c=504..632`；`span = 632-144 = 488`，`sum(height) = 384`，`gap = 52` → `b` 计划 `324`

折算屏幕（`scale 0.54375`）：`gap 87.00` / `28.27`，`b` 位移 `−17.40` / `+19.57`。

## D5 · 读数

```
[T16c5] x gap1=87.00 gap2=87.00 b.left 565.20->547.80
[T16c5] y gap1=28.27 gap2=28.27 b.top 272.85->292.42
  2 passed (5.7s)       # 单跑
  37 passed (28.5s)     # 全量（既有 35 条零退化）
```

两段间隙相等且与手算逐位一致，`undo` 精确复位。

## D6 · 门禁纪律这次落地了

上一刀出过 `gate=2` 与 `push=0` 并存的事故，本刀把判据串进命令：

```
pnpm --filter @repo/e2e typecheck; gate=$?; test "$gate" = "0" || { echo "typecheck 未过，停手"; exit 1; }; git commit …
```

`tc=0` 后提交 `205e580`。`e2e` 包不在 turbo 任务图内，本刀只影响 `@repo/e2e#typecheck`，故不跑全量门禁。

## D7 · 合刀

`205e580` → `git merge --no-ff` → `cc6afcd`，`merge=0` / `push=0`，10 files changed（新增 `env.ts`、`t16c5` 两个文件）。

## §5 · B 线并行运行手册（本刀解锁后的用法）

`ve-r2`（5273/5274/5285）与主仓（5173/5174/5175）可以同时跑 e2e：

```bash
# ve-r2 里先起三条服务（注意 vite 不认 `-- --port` 转发）
cd /Users/Zhuanz/Projects/ve-r2
pnpm --filter @repo/editor exec vite --port 5273 &
pnpm --filter @repo/player exec vite --port 5274 &
# harness 静态根随 `preview:harness` 起在 5285（e2e/vite.config.ts 里同一个 fixtures 目录）

# 然后用覆盖后的 URL 跑，跳过 webServer
E2E_EXTERNAL=1 \
E2E_EDITOR_URL=http://localhost:5273 \
E2E_PLAYER_URL=http://localhost:5274 \
E2E_HARNESS_URL=http://localhost:5285 \
CI=1 pnpm --filter @repo/e2e e2e
```

硬约束仍在：`workers: 1`、`fullyParallel: false`，单条线内部仍是串行；并行的收益在「两条线互不抢端口」，不在「一条线里多开 worker」。

## §坑（本轮新增 5 条）

1. **改 URL 覆盖必须同时改三处**（config 常量 / 7 个 spec / `webServer`），少一处就是空壳，而且失败形态是「120s 超时」而非明确报错，极难定位。
2. **`webServer` 的健康检查不会因为 URL 变了就去起对应端口的服务**——它起的是 `command` 里写死的默认端口。覆盖 URL 必须配 `EXTERNAL_SERVERS` 跳过。
3. **分布 + 锁定：锁 `first` 才有可观察位移**。锁中间元素时 `first` 固定、`span` 由 `last` 决定，`a`/`c` 的新坐标与旧坐标相同，过滤后一个像素不动——用例会假绿。
4. **负向验证比正向验证便宜**：把 URL 指向死端口看 `ECONNREFUSED`，比在 `ve-r2` 起三条服务再跑快一个数量级，且同样能证明 env 生效 + `webServer` 被跳过。
5. **`gate=$?` 要在 `pnpm` 之后立刻取**，中间插任何命令都会把它覆盖掉。

## §7 收官后余项

1. `ve-r2` 侧的 5285（harness）由 `pnpm --filter @repo/e2e preview:harness` 起，端口若也要可配，需在 `e2e/vite.config.ts` 里读 `E2E_HARNESS_PORT` ——本刀只做了 URL 侧，端口侧仍是写死。
2. 4 元素分布（两个中间同时动）仍未覆盖——`79` §7 第 1 项。
3. 分布方向只验了 `lock a` + 三元素；`lock b`（空操作）与 `lock c` 两种组合没有用例，其中 `lock b` 恰好是「应该什么都不动」的边界，值得补一条**反例**（断言零位移、零命令）。
4. `62`/`65` 旋转手测仍未做（需 Mac 上手拖）。
5. `hidden` 契约缺口、`animation.add` 缺口、元素 id 统一发号三条 Open Question 仍未表态。
