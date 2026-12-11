# 10 · 在 Qoder CN 里从零建到能跑

> 目标：在一个**空目录**里，用 Qoder CN 把 `visual-editor` 建出来，直到 `pnpm dev` 起得来、浏览器返回 200。
> 本文所有命令都可直接复制粘贴。默认 macOS / Linux bash；Windows 差异见每步末尾。

## 0 先定义"跑通"，否则永远算没跑通

四条全部满足才算跑通，缺一条都不是：

| # | 判据 | 命令 | 期望 |
| --- | --- | --- | --- |
| G1 | 全仓构建绿 | `pnpm build` | 每个 packages/* 出 `dist/index.js`、`index.cjs`、`index.d.ts`、`index.d.cts` |
| G2 | 测试绿 | `pnpm test` | 无用例的包不报错退出 |
| G3 | 类型绿 | `pnpm typecheck` | 零错误 |
| G4 | 编辑器起得来 | `curl -s -o /dev/null -w "%{http_code}" http://localhost:5173/` | `200` |

G1–G3 是"包能对外被消费"，G4 是"应用能跑"。**很多人只验 G4，结果 dev 能跑、包是坏的**——因为 Vite dev 走源码，不走 `dist`。

## 1 九步总览

| 步 | 做什么 | 产出 | 大约耗时 | 卡住的信号 |
| --- | --- | --- | --- | --- |
| 1 | 装 Node / pnpm / Qoder IDE / Qoder CLI | 四个命令都能出版本号 | 15 分钟 | `command not found` |
| 2 | 建空仓 + 忽略规则 | 空 git 仓 | 3 分钟 | — |
| 3 | 写根配置（6 个文件） | pnpm workspace + turbo | 10 分钟 | `ERR_PNPM_NO_MATCHING_VERSION` |
| 4 | 建 smoke 包，验工具链 | 一个能打包的包 | 15 分钟 | dts / exports 报错 |
| 5 | 放入骨架与文档 | 8 个包 + docs | 5 分钟 | — |
| 6 | Qoder 打开项目、索引、规则生效 | agent 能说出包边界 | 10 分钟 | 规则没读到 |
| 7 | 派 B1（X01/X02） | 两个新包 + 统一动画属性 | 0.5–1 天 | agent 乱改根配置 |
| 8 | 起 editor 壳 | 5173 返回 200 | 30 分钟 | 端口占用 / React 版本冲突 |
| 9 | 提交 baseline | 一个 commit + tag | 3 分钟 | — |

**第 4 步是分水岭。**smoke 包跑通之前不要往下走：它验证的是"这套构建形状能不能被 Node 消费"，后面 8 个包只是复制同一个形状。

## 2 Step 1 · 装环境

```bash
# 2.1 Node 22（已有就跳过；nvm 用户）
node -v            # 需要 >= 22.0.0
# 若版本不对：nvm install 22 && nvm use 22

# 2.2 pnpm 11（用 corepack，不要 npm i -g pnpm，避免版本漂移）
corepack enable
corepack prepare pnpm@11.7.0 --activate
pnpm -v            # 期望 11.7.0

# 2.3 Qoder CN CLI
curl -fsSL https://static.qoder.com.cn/qoder-cli-cn/install.sh | bash
qodercn --version

# 2.4 git（macOS 自带）
git --version
```

Qoder CN IDE 去 <https://qoder.cn/download> 下载（macOS 按芯片选 Apple Silicon / Intel）。装完登录阿里云账号。

Windows 对照：Node 用官方 msi；pnpm `corepack enable` 后在 PowerShell 执行同一句 `corepack prepare pnpm@11.7.0 --activate`；CLI 用 `irm https://static.qoder.com.cn/qoder-cli-cn/install.ps1 | iex`。

## 3 Step 2 · 建空仓

```bash
mkdir -p ~/Projects/visual-editor && cd ~/Projects/visual-editor
git init -b main

cat > .npmrc <<'EOF'
registry=https://registry.npmmirror.com
strict-peer-dependencies=false
EOF
```

`.npmrc` 只为国内拉包快；如果公司有私有 registry，换成自己的地址，不要留着冲突。

`.gitignore` 直接从下面这段拷（比默认模板多了 Supabase、导出产物、draft 目录的处理）：

```bash
cat > .gitignore <<'EOF'
# 依赖与包管理
node_modules/
.pnpm-store/
.pnpm-debug.log*

# 构建产物
dist/
build/
out/
*.tsbuildinfo
.turbo/
storybook-static/
.vite/
.eslintcache
.swc/

# 测试
coverage/
playwright-report/
blob-report/
test-results/
playwright/.cache/

# 环境变量：只留模板
.env
.env.*
!.env.example
!.env.*.example

# 日志
*.log
logs/
npm-debug.log*
yarn-debug.log*

# Supabase 本地状态
supabase/.branches/
supabase/.temp/
supabase/.env
.branches/

# 导出产物与本地素材
exports/
.local-assets/

# 系统与编辑器
.DS_Store
Thumbs.db
.idea/
*.swp
.vscode/*
!.vscode/extensions.json
!.vscode/settings.json

# 中间产物
draft_*_folder/
/*.zip
.tmp/
tmp/
EOF
```

## 4 Step 3 · 写根配置

六个文件，顺序无所谓，内容必须一字不差（这些是踩过坑的版本）。

**4.1 `package.json`**

```bash
cat > package.json <<'EOF'
{
  "name": "visual-editor",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "packageManager": "pnpm@11.7.0",
  "engines": { "node": ">=22" },
  "scripts": {
    "dev": "turbo run dev",
    "build": "turbo run build",
    "test": "turbo run test",
    "typecheck": "turbo run typecheck",
    "lint:pkg": "pnpm -r --if-present run lint:pkg",
    "check:exports": "pnpm -r --if-present run check:exports",
    "storybook": "pnpm --filter @repo/storybook dev"
  },
  "devDependencies": {
    "@arethetypeswrong/cli": "catalog:",
    "@microsoft/api-extractor": "catalog:",
    "prettier": "catalog:",
    "publint": "catalog:",
    "turbo": "catalog:",
    "typescript": "catalog:",
    "vite": "catalog:",
    "vite-plugin-dts": "catalog:",
    "vitest": "catalog:"
  }
}
EOF
```

**4.2 `pnpm-workspace.yaml`（版本唯一来源）**

```bash
cat > pnpm-workspace.yaml <<'EOF'
packages:
  - "apps/*"
  - "packages/*"

catalog:
  zod: ^4.6.7
  vite: ^8.4.1
  vite-plugin-dts: ^5.1.2
  vitest: ^5.1.2
  typescript: ^5.9.3
  turbo: ^2.11.13
  prettier: ^3.6.2
  "@microsoft/api-extractor": ^7.52.0
  publint: ^0.3.25
  "@arethetypeswrong/cli": ^0.18.5
  react: ^19.3.1
  react-dom: ^19.3.1
  "@types/react": ^19.3.0
  "@types/react-dom": ^19.3.0
  "@vitejs/plugin-react": ^5.0.4
  "@supabase/supabase-js": ^2.57.0
  jsdom: ^27.0.0
EOF
```

`catalog` 是这套工程最省事的一处设计：版本只在这里写一次，包里一律 `catalog:`。改了这里，全仓一起变。

**4.3 `turbo.json`**

```bash
cat > turbo.json <<'EOF'
{
  "$schema": "https://turbo.build/schema.json",
  "tasks": {
    "build": { "dependsOn": ["^build"], "outputs": ["dist/**"] },
    "typecheck": { "dependsOn": ["^build"] },
    "test": { "dependsOn": ["^build"], "outputs": [] },
    "dev": { "cache": false, "persistent": true }
  }
}
EOF
```

`test` 的 `outputs` 必须是 `[]`，别写 `coverage/**`——否则缓存会把覆盖率结果串包。

**4.4 `tsconfig.base.json`**

```bash
cat > tsconfig.base.json <<'EOF'
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "moduleDetection": "force",
    "resolveJsonModule": true,
    "jsx": "react-jsx",

    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,

    "allowImportingTsExtensions": true,
    "verbatimModuleSyntax": true,
    "isolatedModules": true,
    "esModuleInterop": true,
    "forceConsistentCasingInFileNames": true,
    "skipLibCheck": true,

    "noEmit": true
  },
  "exclude": ["node_modules", "dist", "**/node_modules"]
}
EOF
```

`allowImportingTsExtensions` 必须开：源码里 `import { greet } from "./index.ts"` 这种带后缀写法在 `noEmit` 下合法，在 `tsc` 默认配置下会报 TS5097——我们就是 `noEmit` 全仓类型检查，所以这条必须显式打开。

**关键：这里没有 `paths`。** 跨包引用一律走包名 + `exports`，paths 会掩盖 exports 写错的问题，等到 CI 或 node16 消费时才炸。

**4.5 `configs/vite.lib.ts`（全仓唯一构建预设）**

```bash
mkdir -p configs
cat > configs/vite.lib.ts <<'EOF'
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin, type UserConfig } from "vite";
import dts from "vite-plugin-dts";

export interface LibConfigOptions {
  root: string;
  entry?: string;
}

function dualTypeEntries(distDir: string): Plugin {
  return {
    name: "repo:dual-types",
    apply: "build",
    closeBundle() {
      const esm = resolve(distDir, "index.d.ts");
      const cjs = resolve(distDir, "index.d.cts");
      if (existsSync(esm) && !existsSync(cjs)) copyFileSync(esm, cjs);
    },
  };
}

export function defineLibConfig(
  options: LibConfigOptions,
  overrides: UserConfig = {},
): UserConfig {
  const pkg = JSON.parse(
    readFileSync(resolve(options.root, "package.json"), "utf8"),
  ) as { dependencies?: Record<string, string>; peerDependencies?: Record<string, string> };

  const external = [
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.peerDependencies ?? {}),
  ];

  return defineConfig({
    root: options.root,
    plugins: [
      dts({
        include: ["src"],
        exclude: ["**/*.test.ts", "**/*.spec.ts"],
        tsconfigPath: resolve(options.root, "tsconfig.json"),
        bundleTypes: true,
        insertTypesEntry: true,
      }),
      dualTypeEntries(resolve(options.root, "dist")),
    ],
    build: {
      target: "es2022",
      sourcemap: true,
      minify: false,
      emptyOutDir: true,
      lib: {
        entry: options.entry ?? "src/index.ts",
        formats: ["es", "cjs"],
        fileName: (format) => (format === "es" ? "index.js" : "index.cjs"),
      },
      rollupOptions: {
        external,
        output: { exports: "named", preserveModules: false },
      },
    },
    ...overrides,
  });
}
EOF
```

两个坑写在这里，别再改回去：

1. dts 插件 v5 必须 `bundleTypes: true`。`rollupTypes` 在 v5 已被忽略，写了等于没写，产物里会留 `export * from './doc'` 这种无扩展名引用，`node16` 解析必失败。
2. `index.d.cts` 不会自动生成，靠 `dualTypeEntries` 复制。删了它，CJS 消费方拿不到类型。

**4.6 `configs` 不是 workspace 包**，不要给它 `package.json`。

**4.7 装依赖**

```bash
pnpm install
```

## 5 Step 4 · 建 smoke 包，先把工具链验穿

这一步只做一件事：证明"包 → dist 四件套 → 被 Node 消费"这条链路通。五分钟能跑完，但它决定后面 8 个包是复制还是返工。

```bash
mkdir -p packages/smoke/src

cat > packages/smoke/package.json <<'EOF'
{
  "name": "@repo/smoke",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "engines": { "node": ">=22" },
  "sideEffects": false,
  "files": ["dist"],
  "exports": {
    ".": {
      "import": { "types": "./dist/index.d.ts", "default": "./dist/index.js" },
      "require": { "types": "./dist/index.d.cts", "default": "./dist/index.cjs" }
    },
    "./package.json": "./package.json"
  },
  "main": "./dist/index.cjs",
  "module": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "scripts": {
    "build": "vite build",
    "test": "vitest run --passWithNoTests",
    "typecheck": "tsc -p tsconfig.json",
    "lint:pkg": "publint --strict",
    "check:exports": "attw --pack ."
  },
  "devDependencies": {
    "typescript": "catalog:",
    "vite": "catalog:",
    "vite-plugin-dts": "catalog:",
    "vitest": "catalog:"
  }
}
EOF

cat > packages/smoke/tsconfig.json <<'EOF'
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "src" },
  "include": ["src"]
}
EOF

cat > packages/smoke/vite.config.ts <<'EOF'
import { defineLibConfig } from "../../configs/vite.lib.ts";

export default defineLibConfig({ root: import.meta.dirname });
EOF

cat > packages/smoke/src/index.ts <<'EOF'
export const SMOKE = "ok" as const;

export function greet(name: string): string {
  return `hello, ${name}`;
}
EOF

cat > packages/smoke/src/index.test.ts <<'EOF'
import { expect, test } from "vitest";
import { greet } from "./index.ts";

test("greet", () => {
  expect(greet("qoder")).toBe("hello, qoder");
});
EOF
```

跑三条验收 + 两条门禁：

```bash
pnpm install
pnpm build
pnpm test
pnpm typecheck

ls packages/smoke/dist
# 必须看到 index.js  index.cjs  index.d.ts  index.d.cts 四个文件

pnpm lint:pkg
pnpm check:exports
```

`publint` 出 "All good!"、`attw` 四模式（node10 / node16-cjs / node16-esm / bundler）全绿，才算这个形状真的能对外用。

最后验一次运行时：

```bash
node --input-type=module -e "import('./packages/smoke/dist/index.js').then(m => console.log('esm', m.SMOKE, m.greet('qoder')))"
node -e "const m = require('./packages/smoke/dist/index.cjs'); console.log('cjs', m.SMOKE, m.greet('qoder'))"
```

为什么要写成 `./packages/smoke/dist/index.js` 而不是 `@repo/smoke`：根目录没有声明这个包的依赖，Node 在根解析不到它。**跨包消费的验证放在 Step 8**（`apps/editor` 声明了 `workspace:*` 才算真消费），这里先验产物本身是好的。

两条都打出 `ok`。**到这里，工具链已经验穿；后面每个包只要照抄 `packages/smoke` 的形状。**

## 6 Step 5 · 放入骨架与文档

两条路，终点一样，差别只在踩坑次数。

### 路 A（推荐）：解压已验证骨架

我会给你一个 `visual-editor-skeleton.zip`，里面是 8 个包 + 3 个 app 目录 + `docs/` + `.qoder/rules/` + `AGENTS.md`，根配置就是上面 Step 3 的版本。解压后 smoke 包可以删（或留着当范例）：

```bash
cd ~/Projects/visual-editor
unzip -o ~/Downloads/visual-editor-skeleton.zip -d .
rm -rf packages/smoke .tmp-tool-results
git init -b main
pnpm install
pnpm build && pnpm test && pnpm typecheck
```

**两个必须补的动作**：① 压缩包不带 `.git`，解压出来的目录**不是 git 仓库**，不 `git init` 后面 `git commit` 会直接报 `fatal: not a git repository`；② macOS 自带 `unzip` 不认 UTF-8 标志，中文目录名会显示成 `???`。如果 `ls docs` 看到问号，改用 Python 重解压（它按 UTF-8 还原文件名）：

```bash
rm -rf docs
python3 -c "import zipfile; zipfile.ZipFile('/Users/Zhuanz/Downloads/visual-editor-skeleton.zip').extractall('.')"
ls docs/项目管理 | head
```

这个包里 **`apps/editor` 已经带好可运行的最小壳**（`App.tsx` 里 `import { SCHEMA_VERSION } from "@repo/schema"`），所以解压完可以直接跳到 Step 8 验 G4，不必自己建壳。

### 路 B（纯手工）：让 Qoder 生成包

如果坚持每个文件都由 AI 产出，跳过解压，在 Step 6 打开 Qoder 后派这个活（这是"包骨架"任务，不是功能任务）：

```text
按 AGENTS.md 第 3 节的目录与依赖方向，创建以下占位包，形状完全照抄 packages/smoke：
packages/ 下：schema、engine、element-spec、renderer、editor-core、ui、editor-ui、data
apps/ 下：editor、player、storybook（先只建 .gitkeep，不写代码）

要求：
1. 每个包的 package.json / tsconfig.json / vite.config.ts / src/index.ts 与 smoke 同构，
   只改 name（@repo/<目录名>）与 dependencies
2. 依赖方向严格单向：schema 不依赖任何包；element-spec 只依赖 schema；
   renderer 依赖 schema + element-spec + react（peer）；
   engine 依赖 schema；editor-core 依赖 schema + engine；editor-ui 依赖 ui + editor-core + renderer
3. 不要写任何业务代码，src/index.ts 只放 export {} 占位
4. 完成后跑 pnpm build && pnpm test && pnpm typecheck 并贴输出
```

## 7 Step 6 · 打开 Qoder，让规则真的生效

1. Qoder CN IDE → 打开文件夹 `~/Projects/visual-editor`。
2. 让它索引仓库（Repo Wiki / Index this repository），首次 1–3 分钟。
3. 规则文件已经在 `.qoder/rules/`，不用在面板里手建。**打开项目后重启一次会话**，规则才会加载。
4. 校准提问（这句很关键，用来验证它真读到了规则，而不是在猜）：

```text
不看代码，只根据 .qoder/rules 和 AGENTS.md 回答三个问题：
1. apps/player 允许依赖 editor-ui 吗？为什么？
2. dts 插件应该用 bundleTypes 还是 rollupTypes？
3. 新增一种元素要改哪几个包，顺序是什么？
```

三个答案都对（不允许 / bundleTypes / schema→element-spec→renderer→面板自动），说明规则生效。答错就检查 `.qoder/rules` 路径与文件名，或 `/memory` 里是否能看到。

CLI 方式等价：

```bash
cd ~/Projects/visual-editor
qodercn            # 进 TUI
/init              # 生成/更新 AGENTS.md（已有则合并，不要覆盖手写内容）
/memory            # 确认项目规则与记忆已加载
```

## 8 Step 7 · 派第一个活：B1

**一次会话只派一条 X，不要一口气说"把 B1 到 B3 都做了"。**中期变更的返工风险全在"agent 顺手多改"。

在 Qoder 里（Quest 或普通 Agent 会话都行）粘贴：

```text
执行 B1（读 docs/技术方案/02 第 C 节、docs/项目管理/05 的 X01/X02 定义）。

范围严格限定：
1. 建 packages/element-spec 与 packages/renderer 两个包，形状照抄 packages/schema
   （package.json / tsconfig.json / vite.config.ts / src/index.ts），
   依赖：element-spec 只依赖 @repo/schema；renderer 依赖 @repo/schema + @repo/element-spec，
   react 走 peerDependencies
2. 在 packages/schema/src/common.ts 导出 AnimatableProperty：
   "x" | "y" | "width" | "height" | "rotation" | "opacity" | "scale"
   把 AnimationTrack.property 改为引用它，删掉原来的字面量联合
3. 不要动 apps/*、packages/editor-ui、configs/vite.lib.ts，不要加 paths，不要新增依赖
4. 完成后依次跑：pnpm build、pnpm typecheck、pnpm lint:pkg，把输出原样贴出来
```

验收（自己跑，不看它的汇报）：

```bash
pnpm build && pnpm typecheck
grep -rn "AnimatableProperty" packages/schema/src | head
grep -rc "scale" packages/schema/src/common.ts
pnpm lint:pkg
```

过了再进 B2。B2 的 prompt 在附录 A。

## 9 Step 8 · 起 editor 壳，拿到 200

> 路 A（解压骨架）已经带了壳，本节只需跑最后的验证；路 B（纯手工）需要先把下面六个文件建出来。

此时 `apps/editor` 还是空的。建一个最小 Vite + React 壳——它的作用是**证明应用层能消费 workspace 包**，不是做功能。

```bash
mkdir -p apps/editor/src

cat > apps/editor/package.json <<'EOF'
{
  "name": "@repo/editor",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "preview": "vite preview"
  },
  "dependencies": {
    "react": "catalog:",
    "react-dom": "catalog:",
    "@repo/schema": "workspace:*"
  },
  "devDependencies": {
    "@types/react": "catalog:",
    "@types/react-dom": "catalog:",
    "@vitejs/plugin-react": "catalog:",
    "typescript": "catalog:",
    "vite": "catalog:"
  }
}
EOF

cat > apps/editor/tsconfig.json <<'EOF'
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "src", "types": ["vite/client"] },
  "include": ["src"]
}
EOF

cat > apps/editor/vite.config.ts <<'EOF'
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true },
});
EOF

cat > apps/editor/index.html <<'EOF'
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>visual-editor</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
EOF

cat > apps/editor/src/main.tsx <<'EOF'
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";

createRoot(document.getElementById("root")!).render(<App />);
EOF

cat > apps/editor/src/App.tsx <<'EOF'
import { SCHEMA_VERSION } from "@repo/schema";

export function App() {
  return (
    <main style={{ fontFamily: "system-ui", padding: 24 }}>
      <h1>visual-editor</h1>
      <p>schema v{SCHEMA_VERSION} · 画布待接入</p>
      <div
        style={{
          aspectRatio: "16 / 9",
          maxWidth: 960,
          background: "#0f172a",
          borderRadius: 8,
        }}
      />
    </main>
  );
}
EOF
```

注意 `import { SCHEMA_VERSION } from "@repo/schema"` 这一行是故意的：它验证**应用层能不能通过 exports 消费 workspace 包**。这行能编译，说明整条链通了。

起服务并验：

```bash
nohup pnpm --filter @repo/editor dev > /tmp/editor-dev.log 2>&1 < /dev/null &
sleep 8
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:5173/
tail -20 /tmp/editor-dev.log
```

`< /dev/null` 不能省：后台进程如果还挂着终端的 stdin，zsh 会把它置为 `suspended (tty input)`，服务随之停住，后面再 `curl` 就是 `000`。这也是为什么第一次 200、之后三次 000。

期望 `200`。看到 5173 端口占用，先 `lsof -ti:5173 | xargs kill -9`。

**到这一步，"跑通"的四条判据全满足。**

## 10 Step 9 · 存基线

```bash
pnpm build && pnpm test && pnpm typecheck
git add -A
git commit -m "chore: monorepo 骨架可运行基线（B1 前）"
git tag baseline-skeleton
```

打 tag 的意义：B2 之后任何"以前能跑现在不能"的争论，`git diff baseline-skeleton` 一查就清楚。

## 11 报错对照表

| 报错 | 真因 | 处置 |
| --- | --- | --- |
| `ERR_PNPM_NO_MATCHING_VERSION` | 包里写了具体版本号，或 catalog 里没这个包 | 改成 `catalog:`，并把版本补进 `pnpm-workspace.yaml` |
| `Cannot find module '@repo/schema'` | 没 build，或 `exports` 指到 `src` | `pnpm build`；确认 exports 四个路径都在 `dist/` |
| `No matching export ... .d.cts` | dts 没生成 CJS 类型 | 检查 `bundleTypes: true` 与 `dualTypeEntries` 是否被删 |
| `No test files found` + exit 1 | 包还没用例 | test 脚本加 `--passWithNoTests` |
| turbo 报 `outputs` 相关 | `test` 任务写了 outputs | 改成 `"outputs": []` |
| Qoder 不遵守规则 | 规则没被读到 | 确认 `.qoder/rules/*.md` 在项目根；重启会话；`/memory` 查看 |
| `qodercn: command not found` | PATH 没刷新 | `source ~/.zshrc`（bash 用 `.bashrc`），或重开终端 |
| 拉包慢 / 403 | 镜像源缺版本 | 临时 `pnpm install --registry=https://registry.npmjs.org` |
| `fatal: not a git repository` | 解压出来的目录没有 `.git` | `git init -b main` 后再 commit |
| `curl` 返回 `000`，进程显示 `suspended (tty input)` | 后台 dev 仍读终端 stdin | 启动加 `< /dev/null`，或改用 `nohup` |
| `Unknown option: 'if-present'` | `pnpm -r exec` 不支持该参数 | 改成 `pnpm -r --if-present run <script>`，脚本写在每个包里 |
| `TS5097: import path can only end with '.ts' ...` | tsconfig 没开允许后缀 | `tsconfig.base.json` 加 `"allowImportingTsExtensions": true` |
| `exactOptionalPropertyTypes` 一片红 | 第三方类型与严格模式冲突 | 只对该包在 tsconfig 里关掉这一条，不要全仓关 |
| `Found another Vite dev process for this project (PID …)` | Vite 8 的项目级命令锁：同一项目只允许一个 dev 实例。**锁里可能是已死的 PID**——Vite 8 不校验存活 | 先 `pgrep -fl vite` 确认真没有活实例；锁里若是死 PID，加 `--bypass-lock` 是安全的。**两个活实例时不要绕过**：共用 `.vite` 缓存会互相干扰 |
| 脚本回显成 `$ vite -- --host 127.0.0.1` | pnpm 11 把分隔符 `--` 原样拼进脚本，后面的参数没到 vite | 改用 `pnpm exec vite --host 127.0.0.1`，不做分隔符转发 |
| `curl http://127.0.0.1:5173` 返回 `000`，但 `lsof` 显示 `[::1]:5173 (LISTEN)` | Vite 的 `host` 解析成 `localhost`，macOS 上只绑 IPv6 | 启动加 `--host 127.0.0.1`；访问用 `127.0.0.1` 而不是 `localhost` |
| 端口在 LISTEN 却连不上，`curl` 无输出或超时才 `000` | 进程被 SIGTSTP 挂起（`ps` 的 `STAT` 见 `T` / `TN`），socket 还在但不处理连接 | `kill -9` 重启。**挂起期间 HMR 不推进**，期间改过的代码不会进页面 |
| headless 截图跑完不出文件 | Edge/Chrome GUI 占用默认 profile，第二实例把请求转给已运行实例后静默退出 | 加 `--user-data-dir=/tmp/edge-shot` 用独立 profile；JS 应用再加 `--virtual-time-budget=3000` |

**判断纪律**：上表多数症状的共同点是"沉默"。空输出、无响应、退出码 0 都不构成证据——必须让命令**明确表态**（`grep` 加反证命令、`curl` 加 `-m 3` 与显式地址、`ps` 看 `STAT`、`ls` 看文件是否真在）。

## 11.1 九条纪律（都踩过）

**一、派发前先校验文档版本。** 派发书、CHG 都在 `docs-sync` 上，而工作区需要手动拉取。执行方看到的是磁盘现状，它无法知道"文件已经推了但你没拉"。

```bash
grep -c "CHG-0NN" docs/技术方案/03-架构变更记录.md
```

返回 ≥ 1 才能派发；返回 0 说明文档没同步，先同步。**不要用"我上次好像拉过了"来判断。**

**二、验收顺序不可补。**

| 顺序 | 发生过的例子 | 后果 |
| --- | --- | --- |
| 先改代码，后跑第 0 步实测 | T04-fix | 只能靠 `git show HEAD:...` 补基线，证据成立但顺序错 |
| 先提交，后手验 | T30-fix | 台账记"merged"时，真鼠标拖拽还没人验过 |

证据可以事后补，**顺序补不回来**——因为第 0 步的意义是"先知道原状再动手"，手验的意义是"先确认再做决定"。

**三、空输出断言必须配反证。** 三种可用反证：同一命令**改动前后对比**（改前必非空）、**同模式在别处命中**、**新符号反向命中**。只报"空"等于没报。

**四、报错 ≠ 拒绝。** 越权断言不许只判「有没有报错」。DDL 改一个列名，夹具就会报 `column does not exist` —— 它和 `new row violates row-level security policy` 在终端里**都是红的**，粗心就会记成"已拒绝"（假绿）。断言必须匹配错误体里的策略关键字，且脚本要先断言基线读数为 1 行，证明"读到东西"这件事本身成立。

**五、门禁范围要写明"排哪些"。** 只写"grep 某目录"是不够的——测试与夹具里出现再正常不过的写法（`Date.now()`、`console.log`、`any`）会把门禁弄红，于是执行方开始改写实现对迎合 grep。**一旦开始"为 grep 而写代码"，门禁就已经失效**：它测的不再是"有没有违规"，而是"能不能躲开正则"。规则：每条 grep 门禁必须同时给出**排除清单**（`--exclude="*.test.ts"`、`--exclude-dir=testing`），执行方**不许**通过改实现/改测试来让 grep 变绿。

**六、不认识的文件先报告，不许删。** 仓库里出现未预期文件（0 字节、空目录、看着像垃圾的 tmp），**第一动作是报文件名 + `git status` 状态**，由人决定。可信的删除理由是"我创建的、我要清理"，不是"它看起来没用"——0 字节文件可能是工具正在写的占位、未完成的重定向目标、用户留的标记。删对了只省一句问，删错了是别人的东西没了。

**七、单测证明不了权限。** 假 client / mock 能证明"逻辑分支走对了"，证明不了"错误码不泄漏存在性""NOT NULL 真的挡住""RLS 真的生效"——这些是**数据库与权限系统的属性**，只有真库 + 多身份（本人 / 外人 / 匿名）能验。本项目两个实例：`createProject` 漏 `owner_id`（假 client 不校验 NOT NULL）、`saveDoc` 越权返 `CONFLICT`（泄漏文档存在）。**两次都是"单测全绿、真库必错"。**

**八、用例不许自己造出被断言的条件。** 测试替身（fake / stub）代表的是**外部世界**，它只该有外部世界的行为——`play()` 之后 `currentTime` 随 `now()` 前进、`pause()` 之后不动。**它不该有"被测者希望它有的行为"。**

实例：T21 初版 B3 断言"容差内不 seek"，而用例每帧手写 `v.currentTimeMs += 16` 把解码位推着走——漂移被人为抹平，`seeks === 0` 成了恒真式，`19` 那类"零命中断言"的假绿换了个壳又回来一次。动机很朴素（"让漂移别太大，免得误红"），但**为了绿而改造世界，是测试的万恶之源**。

自检问句：**这条用例如果把实现删掉，它还绿吗？** 如果还绿，它测的不是实现。

**九、破坏验证先证明"我改到了东西"。** 破坏验不红有两种完全不同的原因：**改错了地方**（根本没破坏）与**破坏得不够**（破坏太小）。前者更常见也更危险——它会被读成"这个用例本来就不红"。

实例：T21-fix 的 M6.4 想把 `allowSelfBuild` 默认值从 false 改成 true 来破坏，但 `allowSelfBuild` 这个字符串**在文件里根本不存在**（功能没落地）。sed 空跑、`cmp -s` 报 `IDENTICAL`、"破坏后仍绿"看起来完全正常，实际**什么都没验**。

判据：破坏前后各跑一次 `grep -c "<会变的那一段字面量>"`，数字必须变化。数字不动 = 破坏没发生。

**注意"会变的那一段"不等于"符号名"**：`grep -c "allowSelfBuild"` 在把默认值 `false` 改成 `true` 时数字不变（改前 5、改后 5），用它当判据会得出"破坏没发生"的错误结论。要用 `grep -c "allowSelfBuild ?? false"`（1→0）这种**包含被改取值**的表达式。同理：`maxDecoders ?? 4`、`seekToleranceMs ?? 66`。

**第三条的两个具体坑（都踩过）：**

- **管道吞退出码**：`grep xxx | head` 的退出码是 `head` 的（恒 0）。要判门禁，绝不接管道。
- **未加引号的 glob 会中止整条命令**：zsh 下 `grep -rn "a|b" packages/ --include=*.ts` 会先当 glob 展开、`no matches found` 直接中止，输出为空。两件事叠在一起，"没执行"就伪装成了"成功且无命中"。凡带 `--include` 一律加引号。

**门禁的子串匹配会误伤标识符（T22 实测）**：`grep -nE "AudioContext|window|document"` 命中了局部变量 `windowStartAudioMs` / `windowEndAudioMs`——变量名里含 `window` 子串。**修法是改名（→ `spanStartAudioMs`），不是放宽门禁**。放宽一次，这条门禁以后就再也挡不住真的 `window.` 调用了。若确实需要容忍，只用词边界 `\bwindow\.`。


**十、破坏验证除了"我改到了东西"，还要"被断言的那个量真的随改动而变"**

两次实测踩到：①M4′ 把相对偏移改回固定锚点后，迟到钳制 `when = max(startAudioMs, spanStart)` 把累积漂移重新吸收了，`whenMs` 在两种锚点下完全相同，漂移只露在 `offsetMs`/`durationMs`——B2 必须断言这两个；②M6 让 `audioReading()` 暂停时返回旧读数，但用例在暂停前从未读过读数，"返回旧值"本来就返回 `null`，红不了——B11 必须先读一次 live 再 pause。

问句升级：不是"实现删掉它还绿吗"，而是**"实现坏掉，这个被断言的量会变吗"**。

**十一、判据上界不许取自被测对象自身的全集最大值**

T22 初版 `boundaryJump ≤ maxJump×1.5`：`maxJump` 是全段一阶差分最大值（含边界窗口），`boundaryJump` 是其子窗口最大值，**子集最大值不可能超过全集最大值**，任何实现都过（含 `stopFadeMs=0`）。改为**解析参照** `slopeRef = ΣA·2πf/fs`（由常量算出，不读渲染结果），并把"对照组喂进判据必须不通过"固化成常驻输出行——否则下一个改这文件的人会把它悄悄改回恒真。


**十二、用 ffmpeg 抽帧比对 yuv 源，必须显式写色彩矩阵**

容器的 `color_space=bt709` / `color_range=tv` **不随帧下传到 rawvideo**，libswscale 回落 BT.601，彩色区整体偏移可凭空造出 +23 个百分点的差异（T32 B12 实测：裸 select 26.17%，加 `scale=in_color_matrix=bt709` 后 3.00%）。**最阴的地方是白色背景 R=G=B 时矩阵不参与，背景完全看不出来错**——量错的样子像"内容全错帧"。变体校验法：`in_color_matrix=bt601` 与裸 select 的 sha256 相同，即可确认默认走的是 601。ffmpeg 9.x 另已移除 `-vsync`，改 `-fps_mode passthrough`。

**十三、要判"是不是那一帧"，用 `argmin`，不要用倍数阈值**

倍数阈值（"错帧 ≥ 2× 正确帧"）要求素材的运动量大于两倍噪声；素材一静，比值上限就锁死（T32 实测噪 3.00% / 运动 2.80%，比值 1.93×，怎么对齐都到不了 2×）。`argmin`——在邻近五帧里取与目标帧差异最小、且最小必须落在正确帧——**没有自由参数，不需要解释"为什么是 2 倍"**。倍数阈值只在内容差远大于噪声时才有意义（如交叉配对相隔 8.5 秒的两帧）。**素材太静时不许换窗口迁就判据**，那是挑样本。

**十四、turbo 的 `test` 必须 `dependsOn` 自身 `build`，不能只写 `^build`**

只写 `^build` 的后果不是"没依赖"，而是**别的包的 test 会把你包的 build 拉起来，和你包的 test 并行**（`editor-ui:test` 的 `^build` 里就有 `@repo/ui#build`）。一旦某包的构建会清空 `dist`（vite `emptyOutDir`）且产物是测试断言的对象（如 `ui` 的 `dist/tokens.css`），测试就会撞进"dist 已清空、还没 cp 回来"的窗口。症状是**偶发红**，跑第二次又绿——所以只跑一次不足以判断。修法是加自身 `build`，**不要**去把断言改软：那条断言明写"缺产物即报错不降级"，是本项目少见的正确写法。

**十五、门禁计数以"用例数"为准，不以 turbo 的 task 实例数为准**

**十六、判据里的具体数值必须能从真实素材算出来，不许凭记忆的常量，也不许只写"看起来够用"的测试素材**

T33 一轮里连错两次：P1 写 `t=7999 可见 / 8000 不可见`（`8000` 已是作品总长，`locateFrame` 返回 `null`，根本没有那一帧），P2 写 `t=2999/3000`（真实 `SCENE_MS` 是 `5000`，边界在 `5000`）。两次都是我记着"场景 3 秒"去写判据。规则：**判据里的每一个毫秒先从素材源码（或 `reduce` 出来的总长）算一遍再写，并注明算式的来源行**。附带一条同一轮踩到的：`parseDoc` 只补 schema 里有 default 的字段，`style` 这类 **required 对象不补**——测试素材必须照 `fixture.ts` 的写法把 `style` 带上，否则报的是 `expected object, received undefined`，看起来像代码坏了。

**十七、`turbo run test --force` 不许在默认并发下跑全量（16GB 机器会打死用例）**

`--force` 忽略缓存后，10 个包的 build 与 test 会同时在跑。T33 实测（M 系 / 16GB）：默认并发下 `@repo/renderer` 的 `renderToCanvas.test.ts` 两次都停在 `1/19` 中断、`@repo/editor-ui:build` 报 ELIFECYCLE，而同一份代码 `--concurrency=2` 连跑两次全绿、`renderer` 稳定 `109 passed`。判据：全量校验一律 `pnpm test --force --concurrency=2`（或在 `turbo.json` 里固定 `"concurrency": 2`）；**看到 `renderer` 掉到 91/109 或某个 build 报 ELIFECYCLE，先换低并发复跑，别去改用例**。

**十八、对 `disabled` 控件的 `.click()` 是空操作；React 里连续同步点击必然点空**

T33 第 4 刀 P3/P4 手测的三条假红（`t=0`、偏差 −2001.7ms、P4 回0=true）全出自这一条：脚本同步先点 `player-mode-film` 再点 `player-play`，而"播放"按钮挂的是 `disabled={mode !== "film"}`，React 在同一微任务里还没重渲染，元素仍是 `disabled`，`.click()` 被浏览器**直接忽略**——`clock.play()` 一次都没被调用。**产品没坏，是测量方法坏了**。改法：每次点击后等两帧（`requestAnimationFrame(() => requestAnimationFrame(res))`）再继续，并把 `disabled` 单独打出来自证。改后 `disabled=false`、`墙钟 2002.1ms / t=2036 / 偏差 33.9ms`、`冻结差 0`、`P4 t=2036 回0=false`，三条一次全过。规则：**"点了没反应"先查 `disabled` 与重渲染时机，不要先怀疑被测代码**——否则会白改一轮产品。同源一条：读数前先确认该状态的**真实期望值**（`scene-1` 只有 `t1`/`s1` 两个元素，`visible=2/2` 才正确，我按记忆报 3/3 又错一次），归入十六条。

**十九、像素比对的参考帧必须与被测同源，且"先验内容、再开比"**

T33 P5 连错三层，全在参考帧上：①拿 `src-t1500.png` 当"导出通路参考帧"，它其实是 T32 B12 的**源测试条**（带 `00:00:01.500 / 45` 时码）；②接着改从 `out-10s-720p.webm` / `out-b12.webm` 抽帧，结果**这两份导出件也是 B12 测试文档**（两块同款彩条并排、白底 55% + 彩条 45%、均值 `(195,194,197)`），根本不是 fixture 的 text+shape；③于是整轮比对恒在 46% 左右、且 ±1px 毫无变化——这个"不随位移改变"的数字本身就是**参考帧不对**的症状，而不是产品失败。规则：**开比之前先看参考帧**（`open` 一眼或打印均值/三点取样），确认它就是要比的那一帧；`over16` 恒定不随对齐变化、`maxdiff` 恒为 255，先怀疑参考物，别改代码。附带结论：目标文档**没有导出件时，像素判据无法成立**，应显式标注"顺延"并说明缺的是哪一份产物，不许拿别的文档的产物凑。

**二十、判"1:1 设备像素"先读 `devicePixelRatio`，别按屏幕猜缩放**

T33 P5 在同一台机上先后出现 `dpr=1` 与 `dpr=2` 两个窗口：dpr=1 时 100% 缩放才是 1 页面像素 = 1 设备像素，dpr=2 时要 50% 才行。我按"Retina 就 2"直接给了 50%，在 dpr=1 的窗口上等于把 1280 渲染成 640，永远对不上。规则：**缩放口径由页面内实测的 `devicePixelRatio` 决定**（连同 `innerWidth/innerHeight` 一起打出来），并且先确认 `inner` 两个数都大于舞台的 CSS 尺寸（1280×720 要 `inner ≥ 1300×760`），否则舞台被裁、任何对齐都是假对齐。另：舞台外框 `getBoundingClientRect()` 拿到的是**滚动容器**尺寸，不等于画布尺寸，别拿它判断画布大小。

**二十一、`vite 8` 有 command-lock：端口被占时第二次启动直接失败，且杀 pnpm 父进程不释放子 `vite`**

T33 第 5 刀实测：`pnpm --filter @repo/player dev` 报 `Found another Vite dev process for this project at http://localhost:5174/ (PID 80146)`。`--bypass-lock` 能绕过，但会两个 dev server 抢同一份 doc。更阴的是：`kill 80146`（pnpm 包装父进程）之后，真正持端口的 `node .../.bin/vite`（PID 25624）仍然活着，`lsof -ti:5174` 照样返 PID。规则：**改完源码重启 dev 前先 `lsof -ti:5174` 核对持有者，要杀的是 `node/.bin/vite` 那个 PID，不是 pnpm 父进程**，确认 `PORT_FREE` 再启动。判"新代码到底生效没有"不看 HMR 有没有弹提示，看**新增的 `data-role` 是否已出现在 DOM 里**——否则拿旧 bundle 跑判据会得到一串假红。

**二十二、判据里的字段不存在时，必须当场翻译成可计算表达式，不许留原名**

`23` 的 P6 原文写 `warns === 0`，而 `ExportCounters` 实际是 `{ selfBuilt, missed, backpressureWaits, encodeFailures, bitmapsClosed }`——**根本没有 `warns`**。照抄的后果是执行方要么自己发明一个字段，要么直接把这条跳过。已落地译法：`encodeFailures === 0 && missed === 0 && progress.reason === null`（只有终态 `done` 才 `reason === null`），打印时前两项相加记作 `warns` 并注明是翻译值，同时打 `framesDropped` 防"没丢帧"被漏判。规则：**派发书写判据前，凡出现具体字段名一律 §0 核对；对不上就当场给等价表达式并写进文档**，不许把"字面做不到"留给执行方临场发挥（与 §5-5 同源）。

**二十三、截屏定位不要用屏幕坐标，改用「整窗截图 + 整行连续同色 run」**

T33 P5 定位连崩三次：`screencapture -R0,0,640,360` 两次截到桌面壁纸——窗口没全屏时视口原点不在屏幕 `(0,0)`，而 `window.screenY` 只给窗口框架位置，`chrome` 高度在 50% 缩放下又和 `outerHeight-innerHeight` 对不上；改「找连续白色行段」被 DevTools 白色面板连成一个 `1568` 行的假带（真实舞台只有 720 行）；改红框后按「最小/最大外包围」取 bbox，被翻译扩展浮层与红色图标撑成 `2374×1791`。可用做法：给被测节点加 `4px outline`（**outline 画在 box 外侧，不占一个内部像素**）→ 整窗截图 → 只在图里找「**整行连续同色 run ≥ 目标宽 ×0.93**」的那一行当顶边，其 run 起点即左端 → 按 `左端+outline宽` 裁剪。散点同色一律忽略，因为散点凑不出 1200 长的整行。

附带：DevTools 里粘贴的代码**不能以 `(() => {` 开头**——Chrome/Edge 的 self-XSS 防护会把该前缀剥掉，于是 `})()` 变成对非函数取值调用，报 `(intermediate value)(...) is not a function`。改用 `var st = …` 逐行赋值，或 `void ((()=>{…})())`。

**二十四、全画布像素判据的上界由前景覆盖率决定，定阈值前先算上界**

P5 原反证写 `over16 ≥ 10%`，实测两份 fixture 画面白底占 99%，前景（任一通道 `<245`）只占 `0.49%`–`0.84%`。全画布 `over16` 的分子最多就是前景像素数，所以 10% 在物理上到不了：跨场景（第一幕标题 vs 第二幕正文+探针）实测也只有 `1.09%`。规则：**定像素阈值前先量前景覆盖率**；阈值超过覆盖率就换成前景内的判据（前景交集、IoU、前景内 over16），或换一张前景足够多的素材，**不许为迁就阈值去改被测素材**（第十三条同源）。T33 最终形态：正证 `over16 ≤ 1%`（实测 `0.8152%`）+ 反证 `前景交集 inter = 0`（同幕 `2912`、跨幕 `0`）。

**五、门禁范围要写明排除清单

`turbo run test` 报的 `Tasks: N successful` 会随 `dependsOn` 变化（T33 加一条 `build` 依赖边，就从 16 变 19 = 10 build + 9 test），**它不能当回归基线**。基线只能是逐包用例数（`schema 6 / ui 11 / element-spec 30 / editor-ui 40 / editor 4 / engine 70 / renderer 109 / data 42 + 51 skipped`）。报"计数变了"必须说清是**用例变了**还是**依赖边变了**，否则等于没说。

**五、门禁范围要写明排除清单

## 12 附录 A · 后续派活 prompt（可复制）

**B2**

```text
执行 B2（读 docs/技术方案/02 的 FieldSpec/ElementSpec 类型定义与四元素 spec 草案）。

顺序固定，一步一验收：
X03 四元素 spec（text / image / video / shape），含默认值与 when 条件显示
X04 createDefault(elementType) 工厂，产物必须能被 @repo/schema 的 parseDoc 接受
X05 <SceneRenderer> 基座：接收 doc + sceneId + t，自己不算时间
X06 四个渲染器：图片、文字、视频、形状；未知类型走灰块兜底
X07 渲染宿主与 renderToCanvas（导出用，复用同一渲染树）

硬约束：
- element-spec 不许 import react / 不许碰 DOM
- renderer 不许 import @repo/editor-ui
- 布局把 0–1 相对值换算成 px 只发生在 renderer
- 动画属性用 AnimatableProperty，不写字符串字面量

完成后跑 pnpm test（四元素默认值必须能过 schema）、pnpm build、pnpm typecheck。
```

**B3**

```text
执行 B3（读 docs/项目管理/05 的 X08、X10、X11 与 09 第 6 节）。

1. X08 属性面板生成器：从 ElementSpec.fields 渲染控件，control 映射到 Radix 组件
2. X10（条件）：若 packages/editor-ui/src/canvas 存在元素绘制，拆除它，保留选中/拖拽/手柄
3. X11（条件）：若面板里有 type === 分支，替换为 X08 生成器
4. 并行任务：T21 视频池、T22 音频混音、T23–T25 数据侧按各自定义推进

验收：
- grep -r "type ===" packages/editor-ui/src 为 0
- editor-ui/src/canvas 净减 ≥200 行（附 git diff --stat）
- 四种元素面板功能等价，画布视觉无变化
```

**每次派活的三个固定尾句**（缺一个 agent 就容易跑偏）：

```text
只改我列的目录；不要动根配置与其他包。
任何"顺手优化"都不要做。
完成后贴出：改动的文件列表 + 验收命令的原始输出。
```

## 13 附录 B · 用 Qoder 的节奏建议

- **一个会话一条任务**（一条 X 或一条 T）。上下文里塞三条任务，agent 会开始"顺手统一风格"，那是最常见的返工来源。
- 每条任务开始前 `/clear`，让它只带 `AGENTS.md` + 规则 + 当前任务进入。
- 让它先给**改动计划**（列文件、列顺序），你确认后再让它动手。这一步能挡掉 80% 的范围溢出。
- 大改之后跑 `/review`，比你自己 diff 快。
- Credits 省法：探索性问题用轻模型，落地实现用强模型；不要让强模型读整个 `docs/`——指定文件路径。
- **台账只能在同步之后改**。`git checkout FETCH_HEAD -- docs` 是整目录覆盖：它会把工作区 `docs/` 下**所有未提交改动**一起抹掉，包括 agent 刚回填的那几行。顺序必须是"先 `git commit` 手上的代码与台账 → 再 fetch/checkout → 再把 agent 的新回填补上"，或者干脆让 agent 别碰台账、等同步完再回填。这条已经踩过一次：T19 收尾时 agent 把 `06`/`07` 的用例数从 13 改成 15，紧接着的 checkout 把它盖回 13，提交记录里看不出来，只有对比才知道少了两行。
- **文档提交后立刻 `git push origin main`**。不是为了让别人看到，是因为"预检"要靠 `origin/main` 比对：本地攒着不推，远端就停在某个旧提交，预检会把一大堆本来就一致的文件报成差异，冲突检测等于失效。

**二十五、`copy()` 不是 console 的通用能力，手测脚本只许 `console.log`**

T34 手测时脚本末句写 `copy(JSON.stringify(out))`，Edge 在该页 console 报 `ReferenceError: copy is not defined`，整段结果没进剪贴板（值本身已 `console.log` 出来，判定不受影响）。`copy()` 是部分 DevTools 会话才挂上的便利函数，不是 `window` 成员。规则：**判据脚本一律 `console.log(JSON.stringify(...))`，不许依赖 `copy` / `$0` / `inspect`**；需要留档就 `console.log` 后手动复制，或写进 `tmp/` 文件。

**二十七、语义修正后，旧断言要按新语义「重算并加强」，不许只改成当前值**

T33-b 刀 1 把 `audioReading()` 从「绝对声卡时间」改成「时间轴位置」后，`audio.test.ts` 三处 `{ seconds: 0.1 }` 报红。把期望值改成 `0`（新实现的实际输出）能让测试变绿，但 `0` 是个坏判据：**"恒返回 0"和"恒返回 tMs"两种错实现都能通过**。正确做法是把算例挪到能区分的地方——`apply(0)` 换成 `apply(1000)`，期望 `{seconds: 1}`：绝对值错得 `0.1`，恒零错得 `0`，两种都抓得住。

规则：改断言前先问"这个新期望值，能不能同时排除旁边的两种错实现"。不能，就换算例，别换数字。这条和第「只靠 0.33ms 富余通过」的旧账是同一类：判据的强度取决于它能否区分错误，而不是它当前是否变绿。

**二十六、判「比例不变」前必须先核容器是不是定尺寸**

T34 P8 原判据写 `|stage 宽高比 − 1.7778| ≤ 0.01`，实测非全屏 `1234×667`（`1.8515`）、全屏 `1896×784`（`2.4199`）、T33 时期 `1074×720`（`1.4917`）——`player-stage` 的尺寸本来就跟随容器，不是固定 `1280×720`。判据要求一个布局本身给不出的量，只能假红（与第二十四条、与 P5 的 `≥10%` 同源）。改写方向：用**能真正反映差异的量**（全屏前后 `w` 由 `1234` 变 `1896` 证明布局真的变了），而不是拿一个常量比例当真理。规则：**任何"应保持不变"的判据，先测一遍"它现在到底是什么值"**，实测值与判据常量对不上，先怀疑判据写错了假设，不要把被测物改去迎合常量。


**二十九、`apply` 之后读 `audioReading()`，音画差值恒为 0**

T33-b 的 P5 第一版在 tick 里 `apply(nowMs, clips)` **之后**立刻读 `reading`，得到 `reading === now`、差值连续二十个采样点全为 0，看起来“音画完美对齐”。原因不是实现好，而是 `apply` 刚把 `readingAnchor` 重置成 `{tMs: nowMs, audioMs: 当前}`，声卡增量从 0 起算——**任何实现**在这一刻都会得到 0，包括“绝对时间没换算”和“锚点从不更新”这两种错实现。

规则：测音画偏差必须在 `apply` **之前**读，那才是时钟本帧判定用的残差（本派发书里叫 `drift` 字段）。任何“差值接近 0”的读数，先问它是不是在基准刚被重置之后取的。

**三十、判据脚本必须先把 `t` 复位到 0**

上一轮跑到 `t=9999`（`totalMs-1`），下一轮脚本直接点 `play()`：tick 第一帧 `nowMs >= totalMs` 成立，立刻 `setT(totalMs-1)`、`pause()`、`setPlaying(false)`，整段采样都在静止状态里读完，报出 `now=10025`、`scheduledDelta=0`、`startedDelta=0`——**看起来像产品缺陷，实际是脚本没复位**。

规则：任何播放判据的第一句都是 `seek(0)` 再等一帧，不要假设页面停在开头。

**三十一、React 受控 `input`/`select` 直接赋 `.value` 会被 value tracker 吞掉**

手测里写 `el.value = "0"` 后 dispatch `input`，`onChange` 不触发。React 在 DOM 节点上挂了 value tracker，直接赋值它认为“值没变”，把事件丢弃。三次 `seek` 全部无效、四条判据读出全 0，就是这个原因。

正确写法：`Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, String(v))` 再 dispatch `input`（`select` 改用 `HTMLSelectElement.prototype`）。规则：**判据脚本里凡改受控控件，一律走原生 setter**；不要用“设完再读 `el.value` 对不对”来自我确认——`el.value` 会是对的，只是 `onChange` 没跑。

**三十二、`driftToleranceMs: 5` 只适用于测试替身，真实声卡要 ≥15ms**

`AudioContext.currentTime` 按渲染块推进（48kHz 下 128 帧 = 2.67ms），再叠加 `now()` 出口 `Math.max(emitted, Math.round(raw))` 的钳位，单帧残差包络约 ±5ms。5ms 容差正好落在噪声带里，`Math.abs(audioMs - raw) > 5` 被随机穿越：实测 1.2 秒内 `resyncs` 涨 10 次、8 秒 33 次，每次 `realign()` 都停全部源再重建（`stopped` 与 `started` 同步涨），听感是每 240ms 一顿。

规则：**噪声带宽度决定容差下限，不能反过来**。容差至少取“量化步长×2 + 取整误差 + 钳位”，本环境取 15ms（≈7ms 的两倍）。改在宿主侧传参，不动引擎默认值——默认值是单测的输入，改了会让那批用例失去区分力。
