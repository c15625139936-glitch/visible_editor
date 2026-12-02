# 可视化编辑器（Monorepo 骨架）

在线 PPT 式的编辑器与播放器：作品由若干「场景」首尾相接，每场景一张固定尺寸画布；时间轴决定"什么时候出现"，画布决定"长什么样"；同一份文档既能翻页演示，也能连续播放并导出视频。

当前仓库处于**骨架阶段，但已经跑得起来**：六个包的 `package.json`、构建配置与最小出口已就位（`schema` 已实现完整模型），`apps/editor` 有一个可 `dev` 的最小壳（Vite + React + 16:9 空舞台，`curl localhost:5173` 返回 200）；`element-spec` 与 `renderer` 待 B1 的 X01 创建。结构与依赖规则以 [`docs/技术方案/01-技术架构.md`](docs/技术方案/01-技术架构.md) 第 6 节为准，任务拆分与验收命令见 [`docs/项目管理/05-任务清单.md`](docs/项目管理/05-任务清单.md)。

## 目录

```
.
├─ apps/                 组装根：只做路由、Provider、页面拼装
│  ├─ editor/            编辑器壳（建设 W3 起）
│  ├─ player/            播放页 + 导出宿主
│  └─ storybook/         组件工作台，聚合各包 stories
├─ packages/
│  ├─ schema/            Zod 文档模型 · 迁移 · 类型（仅依赖 zod）
│  ├─ engine/            时钟 · resolve 求值 · 播放调度 · 帧合成（零 React）
│  ├─ element-spec/      元素规格：可设参数 · 默认值 · 能力位 · 一致性门禁（零 React，待建）
│  ├─ renderer/          React 渲染实现 · 渲染注册表 · 只读宿主 · 离屏导出入口（待建）
│  ├─ editor-core/       命令 · 撤销 · 几何吸附 · 时间轴编辑（零 React）
│  ├─ ui/                Radix 封装 · 设计令牌 · 通用原语
│  ├─ editor-ui/         画布与时间轴视图组件，stories 在此
│  └─ data/              Supabase 类型化访问层
├─ configs/              共享的 eslint / tsconfig / 构建预设
├─ supabase/             migrations · functions
├─ e2e/                  Playwright 集成与端到端用例
├─ docs/
│  ├─ 项目管理/          PRD、计划、用例、任务清单、跟踪台账、中期重排、Qoder 开工指南
│  └─ 技术方案/          技术架构、元素扩展点方案、架构变更记录
├─ .qoder/rules/         Qoder CN 项目规则（构建 / zod / 渲染 / 测试四类）
├─ AGENTS.md             项目宪法入口，Qoder 每次会话自动加载
├─ pnpm-workspace.yaml   workspace 范围
├─ package.json          根脚本与工具链依赖
├─ turbo.json            任务图与缓存
├─ tsconfig.base.json    共享 TS 选项（无 paths，跨包解析走 exports）
└─ .gitignore
```

六个包已建立最小可构建单元：`package.json`、`tsconfig.json`、`vite.config.ts`、`src/index.ts`（`schema` 已实现完整模型，其余为占位导出）。`element-spec` 与 `renderer` 是计划新增的两个包，目录与配置随 X01 落地，当前尚未创建。`apps/player` 与 `apps/storybook` 仍保留 `.gitkeep`（`apps/editor` 已有可运行的最小壳）；`configs/` 里 `vite.lib.ts` 是唯一真正的构建预设，`.gitkeep` 只为占位。git 不跟踪空目录，占位文件保证 clone 后结构不丢。

## 依赖方向（单向，不得反向）

| 层 | 包 | 允许依赖 | 禁止 |
| --- | --- | --- | --- |
| 应用 | `apps/editor` `apps/player` `apps/storybook` | 全部下层包 | 被任何包 import |
| 接入 | `packages/data` | schema、supabase-js | React 组件、editor-core |
| 视图 | `packages/ui` `packages/editor-ui` | schema 类型、engine 类型、element-spec、renderer、ui、Radix | data、apps、自实现元素绘制 |
| 渲染 | `packages/renderer` | schema、element-spec、engine（仅类型）、react（peer） | editor-core、editor-ui、ui、data、apps |
| 规格 | `packages/element-spec` | schema、zod | React、DOM、ui、editor-ui、renderer |
| 逻辑 | `packages/engine` `packages/editor-core` | schema | React、ui、data、apps |
| 模型 | `packages/schema` | zod | 其余全部 |

应用层是组装根，业务逻辑超过两屏必须下沉；每个包只有 `src/index.ts` 一个公开面，深层引用由 `package.json` 的 `exports` 字段封死。

## 根配置说明

- **pnpm-workspace.yaml**：纳入 `apps/*`、`packages/*`，并用 `catalog:` 统一定义所有工具链版本——版本只在这里写一次，任何包再写版本号都算违规。
- **package.json**：脚本经 `turbo run` 转发；`affected:*` 只跑受影响的包；`lint:pkg` / `check:exports` 由每个包各带一条脚本（`publint --strict` / `attw --pack .`），根脚本用 `pnpm -r --if-present run` 聚合——注意 `pnpm -r exec` **不支持** `--if-present`，写在 `exec` 上会直接报 `Unknown option`。
- **turbo.json**：`build` 依赖 `^build`，`test`、`typecheck` 同样依赖上游构建；`dev` 常驻不缓存。
- **tsconfig.base.json**：`strict` 全开，`moduleResolution: "Bundler"` 全仓统一，`noEmit` 只做校验；不再用 `paths` 手写映射——跨包引用交给 workspace 链接与 `exports`，否则会掩盖真实的解析错误。
- **.gitignore**：覆盖依赖、构建产物、测试报告、`.env`（保留 `*.example`）、Supabase 本地状态、导出产物与编辑器临时文件。`pnpm-lock.yaml` 必须入库。

## 构建与产出

所有 `packages/*` 使用同一份 Vite 库预设 `configs/vite.lib.ts`，一次构建产出四种文件：

```
dist/index.js       ESM
dist/index.cjs      CJS
dist/index.d.ts     ESM 类型声明（bundleTypes 合并为单文件）
dist/index.d.cts    CJS 类型声明
```

`package.json` 的 `exports` 按条件分流（`import` 拿 ESM + d.ts，`require` 拿 CJS + d.cts），同时保留 `main`/`module`/`types` 兼容老工具。依赖一律 external，不打包进产物，避免第二份 zod 或 React 实例。

已验证：`publint` 无错误，`attw` 在 node10 / node16-CJS / node16-ESM / bundler 四种解析模式下全部通过。新增包时套用同样的 `package.json` 与 `vite.config.ts`，不要自创格式；`pnpm lint:pkg`、`pnpm check:exports` 应作为 CI 门禁。

## 模型层约定（packages/schema）

文档模型、字段约束、跨字段校验全部由 zod v4 定义，**禁止手写 `isValidDoc()` 一类的校验函数**。三个入口固定：

- `parseDoc(input)`：失败抛 `ZodError`；
- `safeParseDoc(input)`：返回带 `success` 判别的结果；
- `describeIssues(error)` / `issuesAsTree(error)`：分别给日志与属性面板用。

跨字段规则（元素时间不越界、id 不重复、动画指向存在、关键帧严格递增）用 `.superRefine`，不做二次遍历。新增字段只需改一处 schema，类型由 `z.infer` 自动推导；任何包里出现手写校验，都视为绕过模型层。

## 下一步

1. **先核定实际状态**：跑 `docs/项目管理/09-中期架构变更任务重排.md` 第 2.2 节的 5 条命令，确认处于 S1 / S2 / S3，再决定 X10–X14 是否触发。
2. **在 Qoder CN 里开工**：照 [`docs/项目管理/10-Qoder从零开工指南.md`](docs/项目管理/10-Qoder从零开工指南.md) 走，规则已放在 `.qoder/rules/`，记忆入口是 `AGENTS.md`。
3. **B1 只做两件事**：X01 建 `element-spec` / `renderer` 两个包，X02 把 `AnimatableProperty` 统一进 `schema`。验收：`pnpm build && pnpm typecheck && pnpm lint:pkg` 三条全绿。
4. 新增包时复制 `schema` 的四个文件（`package.json`/`tsconfig.json`/`vite.config.ts`/`src/index.ts`），只改 `name` 与依赖，不要改结构。`element-spec` 只依赖 `schema`，`renderer` 把 React 放 `peerDependencies`。
5. 批次顺序以 `06-任务跟踪台账.md` 的 **B1–B6** 为准，W 编号只作历史归属；不要跨批并行。
