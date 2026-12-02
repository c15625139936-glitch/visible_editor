---
trigger: always_on
alwaysApply: true
---

# 10 · 构建与包导出

## 唯一构建入口

`packages/*` 的 `vite.config.ts` 只有这一种写法：

```ts
import { defineLibConfig } from "../../configs/vite.lib.ts";

export default defineLibConfig({ root: import.meta.dirname });
```

- 不要自己写 `build.lib`，不要在包里再定义一份 dts 插件配置。
- `import` 路径必须带 `.ts` 扩展名（`verbatimModuleSyntax` + Bundler 解析下的硬要求）。
- 依赖 Vite 8 默认的 `es2022` 目标，不额外加 babel/terser 链。

## 产物约定（四件套，缺一不可）

```
dist/index.js     ESM
dist/index.cjs    CJS
dist/index.d.ts   ESM 类型
dist/index.d.cts  CJS 类型
```

两条已经踩过的坑，不要再犯：

1. dts 插件 v5 用 **`bundleTypes: true`**，`rollupTypes` 在 v5 已被忽略——写了也不生效，产物里会留 `export * from './doc'` 这类无扩展名引用，`node16` 下必失败。
2. `index.d.cts` 不是自动生成的，靠 `configs/vite.lib.ts` 里的 `dualTypeEntries` 复制；不要手写，也不要删。

## package.json 形状

```json
{
  "type": "module",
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
  "types": "./dist/index.d.ts"
}
```

- **`exports` 不许指向 `src`**。消费方解析的是 `dist`；指向 src 会让 `node16` 与 attw 双红。
- 顶层 `types` 只是兼容老工具，不能代替 `import`/`require` 各自的条件 types。

## 依赖版本

- 一律 `catalog:`，不在包内写 `^1.2.3`。
- 新依赖先加到 `pnpm-workspace.yaml` 的 `catalog`，再在包里引用。
- 运行时依赖进 `dependencies`（会被 external 掉），构建/类型依赖进 `devDependencies`。
- 不要把 React / zod 打进库产物：`configs/vite.lib.ts` 已按 `dependencies` + `peerDependencies` 外置，别绕开它。

## 提交前必须跑

```bash
pnpm build
pnpm lint:pkg       # publint --strict
pnpm check:exports  # attw：node10 / node16-cjs / node16-esm / bundler
```

三条不过，说明包对外不可消费，功能写得再对也不算完成。
