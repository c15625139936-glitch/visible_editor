# 可视化编辑器（visible_editor）

一个在线演示编辑器：作品由若干「场景」首尾相接，每场景一张固定尺寸画布。画布决定**长什么样**，时间轴决定**什么时候出现**；同一份文档既能翻页演示，也能连续播放，还能导出成视频。

当前状态：**可用**。8 个包 + 3 个应用，1644 条单测通过（另有 data 包 68 条需真实 Supabase 的集成用例默认跳过）、41 个端到端 spec、32 个门禁任务全绿。界面已按剪映式工作流改造完成（顶栏三段 / 右栏分组 / 时间轴工具条 / 深色默认 / 轨道图标）。

## 快速开始

```zsh
pnpm install
pnpm --filter "@repo/editor-ui..." build     # 先构建依赖包（单测与门禁走 dist）

pnpm --filter @repo/editor dev               # 编辑器  http://localhost:5273
pnpm --filter @repo/player dev               # 播放页  http://localhost:5274
```

编辑器不带 `?project=<uuid>` 时进入**示例文档模式**，所有改动只在本机，不需要 Supabase。要接云端再配 `.env.local` 里的 `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`。

门禁（提交前必跑）：

```zsh
pnpm turbo run typecheck test build           # 32 个任务
```

## 原理：四条不变量

整个系统可以由四条规则推导出来，任何代码与它们冲突都是代码错。

1. **场景是编辑单位，时间轴是编排单位。** `Doc.scenes` 有序且各带 `duration`，时间轴起点由前序累加得出（`sceneStarts`），不落库——插入/删除/改时长场景时后续起点自动正确。
2. **一份文档驱动全部。** 编辑画布、播放页、导出，都只经一个纯函数 `resolveScene(scene, t) → SceneSnapshot`。没有第二套求值，所以"编辑器里看到的"就是"导出的"。
3. **画布尺寸作品级锁定，坐标存 0–1。** 元素位置是画布比例而非像素，同一文档可渲染到 600px 的编辑区、全屏播放页与 1080p 导出，换算只在渲染器内部一次。
4. **时间存整数毫秒，动画是时间的纯函数。** 动画只存关键帧，某刻的值由 `(关键帧, t)` 插值得出。于是"跳到 3.2s"与"播放到 3.2s"画面完全相同——这是可拖播放头、可逐帧导出、可帧级测试的前提。

一次编辑的完整链路：

```
指针事件 → 意图 → 纯函数判定（groupDragDelta / planShiftTiming）
        → 命令（31 种，数据不是动作）→ applyCommand(doc, cmd) → 新 doc（纯函数）
        → store 压栈（before/after，上限 100 条）
        → resolveScene(scene, playheadMs) → SceneSnapshot
        → renderer：DOM 合成（屏幕）/ SVG foreignObject → canvas（导出）
```

导出与屏幕是两条绘制通路，因此有 `e2e/frame-parity.spec.ts` 做像素级对账（同一时刻、同一尺寸，差异像素比 ≤ 5%，容差只吸收抗锯齿）。

完整原理见 [`docs/技术方案/04-项目总结与原理.md`](docs/技术方案/04-项目总结与原理.md)。

## 仓库结构

```
apps/
  editor/        编辑器（画布 + 时间轴 + 属性面板 + 导出/分享）
  player/        播放页 + 离屏导出宿主
  storybook/     组件工作台
packages/
  schema/        Zod 文档模型 · 迁移 · 类型（只依赖 zod）
  engine/        时钟 · resolveScene 求值 · 帧合成（零 React）
  editor-core/   命令 · 撤销 · 几何吸附 · 时间轴编辑（零 React）
  element-spec/  元素字段规格 · 默认值 · 一致性门禁（零 React）
  renderer/      React 渲染实现 · 渲染注册表 · 离屏导出
  editor-ui/     画布与时间轴视图组件 · 设计令牌消费方
  ui/            Radix 封装 · 设计令牌 · 通用原语
  data/          Supabase 类型化访问层
configs/         共享 eslint / tsconfig / 库构建预设
supabase/        migrations（11）· edge functions（4）
e2e/             Playwright 端到端（41 个 spec）
docs/            技术方案 / 项目管理
```

## 依赖方向（单向）

| 层 | 包 | 允许依赖 | 禁止 |
| --- | --- | --- | --- |
| 应用 | `apps/editor` `apps/player` `apps/storybook` | 全部下层包 | 被任何包 import |
| 接入 | `packages/data` | schema、supabase-js | React 组件、editor-core |
| 视图 | `packages/ui` `packages/editor-ui` | schema、engine、element-spec、renderer、ui、Radix | data、apps、自实现元素绘制 |
| 渲染 | `packages/renderer` | schema、element-spec、engine（仅类型）、react（peer） | editor-core、editor-ui、ui、data、apps |
| 规格 | `packages/element-spec` | schema、zod | React、DOM、ui、editor-ui、renderer |
| 逻辑 | `packages/engine` `packages/editor-core` | schema | React、ui、data、apps |
| 模型 | `packages/schema` | zod | 其余全部 |

每个包只有 `src/index.ts` 一个公开面，深层引用被 `package.json` 的 `exports` 封死。应用层是组装根，业务逻辑超过两屏必须下沉。

## 质量门禁

| 关卡 | 规模 | 说明 |
| --- | --- | --- |
| 单测 | 1644 条通过（+68 需真实 Supabase 的集成用例默认跳过） | editor 544 / editor-ui 239 / renderer 215 / editor-core 208 / engine 113 / data 90 / player 90 / schema 89 / element-spec 35 / ui 21 |
| 端到端 | 41 spec | 含像素级双通路对账、导出预算、分享流程、时间轴交互 |
| 类型 | `tsc --noEmit` | 全仓 10 个包/应用 |
| 门禁 | 32 任务 | `pnpm turbo run typecheck test build` |

三个防"改一半"的机制：

- `COMMAND_KINDS` 与 `CommandKind` **双向类型锁**，漏一个成员编译不过；
- 三处测试**硬编码命令条数**（现 31），新增命令必须同时面对这三处；
- `element-spec` 与 `schema` **双向覆盖门禁**：两侧任一侧多/少一个字段都红。

原则：判据必须断言数字；改断言只允许因为"被断言的事实合法地变了"，并在提交信息与 docs 里写明变的是事实还是断言。

## 构建产物

所有 `packages/*` 使用同一份 Vite 库预设，一次产出 ESM/CJS + 两套类型声明，依赖一律 external（不打包第二份 zod 或 React）。`publint` 与 `attw`（node10 / node16-CJS / node16-ESM / bundler 四种解析）作为包出口门禁。

## 文档

| 文档 | 内容 |
| --- | --- |
| [`docs/技术方案/01-技术架构.md`](docs/技术方案/01-技术架构.md) | 架构结论、选型取舍、分层与包边界、核心机制、数据与云 |
| [`docs/技术方案/02-元素扩展点技术方案.md`](docs/技术方案/02-元素扩展点技术方案.md) | `element-spec` / `renderer` 设计、`FieldSpec` 契约、防漂移门禁 |
| [`docs/技术方案/03-架构变更记录.md`](docs/技术方案/03-架构变更记录.md) | 架构层决策的动机、影响面、回滚方式 |
| [`docs/技术方案/04-项目总结与原理.md`](docs/技术方案/04-项目总结与原理.md) | **总结报告**：四条不变量的推导、完整数据流、UI 改造七刀复盘、边界与不做清单 |
| [`docs/项目管理/`](docs/项目管理/) | PRD、计划、用例、任务清单、任务台账（CSV）、历次合刀记录 |

## 已知边界

明确不做，以及做的触发条件（详见 04 文档第十一节）：

- 素材引用表 / 引用计数 / 孤儿 GC —— 需跨文档共享或单项目 >500 对象；
- 命令的"逆操作"实现 —— 当前用 before/after 快照，100 条历史上限下无压力；
- 跨场景移动元素（时间轴块任意重排）—— 等真实诉求；
- 多人协作编辑 —— 当前是单写者 + 版本号模型。
