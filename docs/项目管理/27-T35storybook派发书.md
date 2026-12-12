# T35 Storybook 视觉回归（派发书）

> 状态：**T35-a merged**（产品 `08d08d8` 骨架、`9fe52a5` 14 条 story）；**T35-b 待启**（视觉基线截图 + CI 步骤 + 像素 diff）。
> 本书记录 T35-a。T35-b 另起一份，避免把「骨架能跑」与「基线能 diff」混成一条验收。

## 0 事实

| # | 事实 | 依据 |
|---|---|---|
| 0.1 | `@storybook/react-vite@11.0.5`，peer `vite: ^6.3.0 \|\| ^7.0.0 \|\| ^8.0.0`、`typescript: ^5.9.0`、`react: ^18 \|\| ^19`；项目 vite 8.4.1 / ts 5.9.3 / react 19.3.1 全落在区间内 | `npm view` |
| 0.2 | `apps/storybook` 原为空目录（仅 74 B `.gitkeep`），`pnpm-workspace.yaml` 的 `packages:` 已含 `apps/*` → 建包无需改 workspace 配置 | `ls -la`、`pnpm-workspace.yaml:2` |
| 0.3 | `@repo/ui` 对外只导七个原语 + `UiSize` / `UiStateProps`；`cn()` 与内部映射函数刻意不导出 | `packages/ui/src/index.ts` |
| 0.4 | `UiStateProps` 提供 `disabled/invalid/size/id/name/aria-*`，七个原语全部继承——`Invalid` story 只需一个 `invalid: true` | `base.ts:20` |
| 0.5 | `SelectOption = { value: string, label: string }` | `select.tsx:22` |
| 0.6 | `@repo/ui` 的 `exports` 指 `dist`，storybook 直接 import 必须先 build；`turbo.json` 的 `typecheck.dependsOn = ["^build"]` 会自动替我们做这件事 | `packages/ui/package.json`、`turbo.json:85` |
| 0.7 | `.gitignore` 已含 `storybook-static/`，`build:storybook` 产物不会进提交 | `.gitignore:122` |
| 0.8 | turbo 的 task 按 **script 名**匹配：包内没有 `build` 只有 `build:storybook` 时不参与 `turbo run build` | `turbo.json` |
| 0.9 | pnpm 11 用 `allowBuilds`（不是旧版 `onlyBuiltDependencies`）；`minimumReleaseAge` 会拦新品，pnpm 自动写 `minimumReleaseAgeExclude` | 实测 |

## 0.3 裁决

- **D1** 版本只进 `pnpm-workspace.yaml` 的 `catalog`，`apps/storybook/package.json` 一律 `catalog:` 引用。包内写 `^11.0.5` 就破「版本只有一处定义」这条闸门。
- **D2** 打包 script 取名 `build:storybook`，**不叫 `build`**。否则每次 `pnpm turbo run build` 都多打一次 5 MB 产物，门禁从 28s 涨到 40s+，而这一期没有产物发布方。
- **D3** 不设 `test` script。该包这一期没有可单测的逻辑，`turbo run test` 跳过它是正确的；门禁只从 30 涨到 31（多一条 `typecheck`）。
- **D4** story 只拍 `packages/ui` 的七原语，**不碰** `EditorProvider` 层。整页 shell 要拖进 `EditorProvider` + `INITIAL_DOC` + `@repo/editor-ui`，成本高一档，且它真正的验收方式是 5173 的真实运行态，story 只是复述。
- **D5** 受控组件用**静态初值**：`args` 给 `value` 与空 `onValueChange`，不写 state。要演示别的值走 Controls 面板手改。
- **D6** `minimumReleaseAgeExclude` 那四条是 pnpm 自动写入、不是人工放宽，commit message 必须标明来源。

## 1 落地

| 提交 | 内容 |
|---|---|
| `08d08d8` | 骨架：`apps/storybook/{package.json,tsconfig.json,.storybook/main.ts,.storybook/preview.ts,src/env.d.ts}` + `pnpm-workspace.yaml` 三处（catalog 2 条 / `allowBuilds` 1 条 / `minimumReleaseAgeExclude` 4 条） |
| `9fe52a5` | 14 条 story：`src/{color,input,number-input,select,slider,switch,textarea}.stories.tsx`，每个 `Default` + `Invalid` |

实测：

| 判据 | 读数 |
|---|---|
| 全量门禁 | `Tasks: 31 successful, 31 total`、`exit=0`、28.6s（T33-b 时为 30 tasks / 18.8s） |
| 骨架 | `VITE ready`、`Local: http://localhost:6006/`；无 story 时页面是 "Couldn't find any stories in your Storybook" |
| 列表 | 左侧 `Primitives` 下七项，各 `Default` / `Invalid` 两条 |
| `Slider` Default | 轨道为项目主色、数值 `40` 带 `%` → `unit` 透传成立 |
| `Color` Invalid | 边框为错误红 → `tokens.css` 注入成立（未注入时只会是普通边框） |
| 单包类型 | `pnpm --filter @repo/storybook typecheck` → `exit=0` |

## 2 三条坑

1. **`install_exit=1` 不是依赖解析失败**。真因是 `ERR_PNPM_IGNORED_BUILDS: esbuild@0.28.2`——vite 8 带了更新版 esbuild，pnpm 严格模式拒绝执行它的 postinstall。不批准时 esbuild 的二进制校验/链接不会发生，起 vite 会报找不到包。
2. **pnpm 写进 yaml 的是占位文本**：`allowBuilds:` 下面那一行是 `esbuild: set this to true or false`，必须手工改成 `esbuild: true`，否则每次 install 都红。
3. **Storybook 11 的空状态长得像崩溃**：整页红框 + "component failed to render properly" 的文案。骨架阶段没有 story 时这是预期结果，不是配置错。

## 3 停手线

- 不把 `build:storybook` 接进 CI。等 T39 需要视觉基线时它才有下游消费方。
- 不给 `apps/editor` 整页 shell 做 story（理由见 D4）。
- 不装 `addon-a11y` / `addon-docs` 全量插件集。这一期目标是「改 `tokens.css` 立刻看到七个控件全变」，不是做组件文档站。
