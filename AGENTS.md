# AGENTS.md

> Qoder CN 每次会话启动都会加载本文件。它是项目宪法的**入口**，细则在 `docs/`；两者冲突时以 `docs/技术方案/` 为准，并顺手把本文件改对。

## 1. 这个项目是什么

在线演示编辑器（类在线 PPT）。作品 = 若干**场景**首尾相接；每个场景一张固定尺寸画布；时间轴决定"什么时候出现"，画布决定"长什么样"；同一份文档同时驱动**编辑、播放、导出视频**。

四条不变量，任何实现都不得绕过：

1. **场景是编辑单位，时间轴是编排单位**。L1 场景轨 / L2 场景内轨 / L3 全局轨，三层各管一件事。
2. **一份文档驱动三个消费端**。编辑、播放、导出读同一份 `Doc`，不复制、不派生第二套数据。
3. **画布尺寸作品级锁定**；元素坐标一律存 0–1 相对值，换算成 px 只发生在 renderer。
4. **时间存整数毫秒**；动画是时间的纯函数——给定同一个 `t`，必须得到同一帧。

## 2. 技术栈

React 19 · TypeScript 5.9 · Zod 4 · Vite 8（library mode）· Vitest 5 · Storybook · Supabase · pnpm + turbo。**Radix UI 一期不引入**（原始技术栈所列；`ui` 用原生元素 + CSS 令牌，弹层类复合组件待命令体系需要时再引，见 CHG-019）。

**版本只有一个来源**：`pnpm-workspace.yaml` 的 `catalog`。任何 `package.json` 里出现具体版本号都是错误，一律写 `catalog:`。

## 3. 目录与依赖方向

```
apps/      editor  player  storybook
packages/  schema  element-spec  renderer  engine  editor-core  ui  editor-ui  data
configs/   vite.lib.ts（库构建预设，不是 workspace 包）
supabase/  e2e/  docs/
```

依赖是**单向**的，违反即 CI 红：

```
schema ← element-spec ← renderer ← (editor-ui | apps/player | 导出宿主)
schema ← engine ← editor-core ← editor-ui
ui ← editor-ui ← apps/editor
schema ← data ← apps/*
```

三条明令禁止：

- `engine` / `editor-core` **不得**依赖 React——内核要能在 Node 里跑（导出、测试）。
- `apps/player` **不得**依赖 `editor-ui`——播放器不能为了渲染去拉整个编辑器。
- `renderer` **不得**依赖 `editor-ui`——渲染不是编辑器视图的一部分。

## 4. 硬约束

1. **Zod v4 是唯一校验层**。禁止手写 `if (x.length > 500) throw`；跨字段规则用 `.superRefine`。对外只暴露 `parseDoc` / `safeParseDoc` / `describeIssues`。
2. **所有 `packages/*` 用 `configs/vite.lib.ts` 构建**，产物固定四件：`dist/index.js`(ESM) + `dist/index.cjs`(CJS) + `dist/index.d.ts` + `dist/index.d.cts`。不输出 UMD/IIFE。
3. **`exports` 双条件各带 types**，`import` 指 `.d.ts`、`require` 指 `.d.cts`。只写 `"types"` 在顶层会让 `node16` 解析失败。
4. **`tsc` 只做 `noEmit`**，不做编译；全仓 `moduleResolution: "Bundler"`，**禁止 `paths`**（paths 会掩盖 exports 写错的问题）。
5. **元素的可设参数只在 `element-spec` 声明，展示行为只在 `renderer` 实现**。编辑器面板不得硬编码字段，播放页与导出必须复用同一个 `<SceneRenderer>`。
6. **不新增包、不改依赖方向**，除非 `docs/技术方案/03-架构变更记录.md` 里有对应 CHG 条目。先登记，再动手。

## 5. 常用命令

```bash
pnpm install
pnpm build          # turbo 全仓构建，必须先绿
pnpm test           # vitest
pnpm typecheck
pnpm lint:pkg       # publint --strict
pnpm check:exports  # attw 四模式
pnpm dev            # 起 editor
```

**改完任何一个包，`pnpm build` 必须能过。** 仓库里消费方读的是 `dist`，不是 `src`；不 build 就去消费，报的是 `Cannot find module`，不是逻辑错。

## 6. 文档索引

| 想知道 | 看 |
| --- | --- |
| 产品范围与不做的事 | `docs/项目管理/01-产品需求PRD.md` |
| 架构、包边界、构建约定 | `docs/技术方案/01-技术架构.md` |
| 元素扩展点：FieldSpec / ElementSpec / 渲染契约 | `docs/技术方案/02-元素扩展点技术方案.md` |
| 为什么这么改、改过什么 | `docs/技术方案/03-架构变更记录.md` |
| 任务定义与依赖（59 个编号） | `docs/项目管理/05-任务清单.md` |
| 当前批次与状态 | `docs/项目管理/06-任务跟踪台账.md`、`09-中期架构变更任务重排.md` |

## 7. 当前阶段

中期架构变更后按 **B1–B6** 批次执行（W0/W1 已完成，W2 已开工）：

- **B1** X01 建包 → X02 规格类型（单线，只有 R1 能动根配置）
- **B2** X03→X04→X05→X06→X07 + X09（R3 主）
- **B3** X08→X10→X11（条件触发）+ T18–T20 改道 + T21–T25
- **B4–B6** = W3 / W4 / W5

**派活前先读 09 第 2 节，跑那 5 条命令核定实际状态。**不要凭计划假设"已完成"或"未开工"。

## 8. 验收口径

- 每条任务在 `05` 里都写了验收命令，**照命令跑，不看"看起来对"**。
- 返工任务以**净行数为负**验收（X10 净减 ≥200 行、X12 首包 gzip 降 ≥60KB）。不接受"新写一套、旧的不删"。
- 提交前自检：`pnpm build` + `pnpm test` + `pnpm typecheck` 三条全绿，再提 PR。
