# 194 · 工程遗留 ②③：fixture 素材自足 + favicon + 统计时间窗

两件工程遗留一次收掉：

- **②** `fixture.ts` 里写死 `http://localhost:5174/demo-audio.wav`、两个 `index.html` 没有 favicon（控制台一条 404 噪声）。
- **③** 访问统计只有全量，没有时间窗——作者看不出"这作品现在还活着没"。

---

## 一、fixture 的示例音频：从"写死一个端口"改成"内联"

原来是一行：

```ts
/** 判据素材：10s，与作品等长；端口由 strictPort 固定，故绝对 URL 稳定。 */
const AUDIO_SRC = "http://localhost:5174/demo-audio.wav";
```

注释里那句"端口由 strictPort 固定，故绝对 URL 稳定"是错的，错了两层：

1. **5174 根本不是播放页**。这个仓的端口分配是 5273 编辑器 / 5274 播放页 / 5175 harness，5174 是历史残留。示例一打开就是一条取不到的音频。
2. **文件不在编辑器的静态目录里**。`apps/player/public/demo-audio.wav` 是播放页的静态资源，编辑器 dev server 不服务它——即使把端口改对，从编辑器里取也是 404。
3. 更根本的：fixture 是**示例模式的文档**，它会进库、会被导出成工程包、会被播放页按 `src` 拉取。任何绝对 origin 都会在别的环境（别的端口、别的机器、静态部署）失效。`src` 在 schema 里是 `z.url()`，所以又不能写相对路径。

改成 0.05 秒静音 WAV 的 `data:audio/wav;base64,…`（2.2KB），fixture 自足：不依赖任何服务在线，`z.url()` 照样通过，工程包导出时按既有规则落成 `assets/000-asset.bin`（`bundleAssetPath` 早就处理了 `data:` 前缀的兜底扩展名）。

判据（`project-bundle.test.ts` 新增一条，3 个断言）：

1. `AUDIO_SRC.startsWith("data:audio/wav;base64,")`；
2. `parseDoc(INITIAL_DOC).scenes[0]?.audio[0]?.src === AUDIO_SRC`——这条同时证明 `z.url()` 认 data: URL；
3. `JSON.stringify(INITIAL_DOC)` 不匹配 `localhost|127\.0\.0\.1`——回归守卫，防有人再塞回一个 host。

### 顺带被这条改动暴露的一个"假绿"用例

`project-file-button.test.tsx` 里有一条「素材取不到也照样出包，并如实报几个取不到」，它原来靠 **jsdom 没有真网络** 来制造失败。fixture 换成 data: URL 之后，data: URL 在 jsdom 里**是取得到的**，于是这条用例变成"素材取到了也出包"——它想验的分支根本没走到，只是恰好还有别的断言把它吊着。

修法不是放宽断言，是**把失败显式造出来**：`vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")))`。用例从此不依赖"环境里没有网络"这种偶然性。

这类"靠环境缺陷才成立的用例"值得单独记一句：一个用例如果在别的环境里会因为环境变好而失去意义，它本来就该显式注入失败。

## 二、favicon：内联 SVG，不再发 `/favicon.ico`

两个 `index.html` 各加一条 `<link rel="icon" href="data:image/svg+xml,…">`，画布图形（深底 + 琥珀色帧）。浏览器不再请求 `/favicon.ico`，控制台那条 404 消失。没有为此新增静态文件，也不需要改构建。

## 三、访问统计的时间窗：全部 / 最近 7 天

### 窗口在服务端过滤，不在客户端切片

`share_play_sessions` 对 anon/authenticated **零策略**，明细只到 Edge Function 里（service role）。客户端手里从来没有明细，所以"时间窗"不可能在客户端算——切换窗口＝**再请求一次**，`days` 进请求体，服务端在聚合前用 `started_at_ms >= now - days*86400000` 过滤。

`cutoff` 用**服务端时钟**，不接受客户端传时间戳——客户端时钟可以随便改。

### 只认 7，不开放任意天数

```ts
const ALLOWED_DAYS = new Set([7]);
```

理由：`days=3` 这种数字没有稳定口径（周中看三天、周一看三天，含义不同），而界面上只有两个按钮；放开任意值等于让一个猜出来的参数改变口径，却没有任何界面能显示"你现在看的是 3 天"。非法值**不报错、退回全部**。

### 显示信回包，不信请求

响应多了两个字段：`windowDays`（实际生效的窗口，`null` = 全部）与 `sinceMs`。面板高亮与空态文案跟 `windowDays` 走，不跟"我刚点了哪个按钮"走。理由是两边可能不一致：请求 `days=3`、函数是老版本不认、或者白名单收紧——回包的 `windowDays` 才是这一刻数字的真实含义。用例专门锁了这条：请求 3、回 `null`，面板按"全部"解释。

### 两个按钮而不是下拉

只有两个值；作者看统计的动作就是"全量看一眼，再切近 7 天看还活着没"。下拉要点两下，按钮一次直达。切换期间**保留旧数字**、只在下面显示"正在取统计…"——整块清空会让"切过去了但没数据"和"正在加载"长得一样。

空态也分两种：全部为空是"把链接发出去"，7 天为空是"最近 7 天没有播放记录（全量数据仍在，切回「全部」可看）"。

---

## 读数

| 项 | 前 | 后 |
| --- | --- | --- |
| schema | 89 | 89 |
| engine | 113 | 113 |
| editor-core | 208 | 208 |
| data | 90 | 90 |
| element-spec | 35 | 35 |
| renderer | 215 | 215 |
| editor-ui | 228 | 228 |
| player | 90 | 90 |
| ui | 21 | 21 |
| **editor** | **510** | **522**（+1 fixture 判据、+11 时间窗） |

门禁 `pnpm turbo run typecheck test build`：**32/32**（17m51s）。

门禁过程中被抓住两处，都不是"测试写错了"而是"真问题"：

1. `app-provider.tsx` 的 `EditorContextValue.stats` 与 `save-session.ts` 的 `ShareTarget.stats` 是**同一个签名写了两遍**。改 `save-session.ts` 时必然漏掉另一处，`TS2345` 直接报出来。这是"类型写两遍"的固定代价，暂时留着（两个上下文确实不该耦合），但每次动这个签名必须两边同时改。
2. 上面那条 fixture 假绿用例。

## 真栈怎么验（Mac，一条命令块）

`functions serve` 是前台进程，**改了函数要重启**才生效。

```zsh
cd /Users/Zhuanz/Projects/visual-editor
git fetch origin main && git reset --hard origin/main
echo "HEAD=$(git log -1 --format='%h %s')"

# 重启统计函数（改了 index.ts 必须重启）
pkill -f "supabase functions serve" 2>/dev/null
nohup npx --yes supabase@latest functions serve --env-file supabase/.env.local >/tmp/ve-fn.log 2>&1 </dev/null &
sleep 12
tail -3 /tmp/ve-fn.log

# 判据：SQL 算"最近 7 天会话数"，与函数 days=7 的回包逐字比
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -P pager=off -c "
select
  count(*) as all_sessions,
  count(*) filter (where started_at_ms >= (extract(epoch from now())*1000 - 7*86400000)::bigint) as last_7d
from share_play_sessions;"
```

然后在编辑器里点「访问统计」→ 切「最近 7 天」，面板上的"播放次数"必须等于上面 `last_7d`，切「全部」必须等于 `all_sessions`。两个数字一致即通过；不一致就是窗口没生效，看 `/tmp/ve-fn.log` 里那条请求的 URL 有没有带上 `&started_at_ms=gte.`。
