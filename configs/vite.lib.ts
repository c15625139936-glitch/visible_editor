/**
 * 全仓唯一的库构建预设：Vite library mode，同时产出 ESM + CJS + 类型声明。
 *
 * 为什么放在 configs/ 而不是做成一个 workspace 包：
 * 它只被各包的 vite.config.ts 消费，属于开发期工具，不产生运行时产物，
 * 做成包反而要多维护一套自身的 exports/types，正是 resolution 混乱的来源。
 */
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin, type UserConfig } from "vite";
import dts from "vite-plugin-dts";

export interface LibConfigOptions {
  /** 包根目录，调用方传 import.meta.dirname */
  root: string;
  /** 入口，默认 src/index.ts */
  entry?: string;
}

/** 把 rollup 出的 index.d.ts 复制一份 index.d.cts，让 CJS 消费方拿到 CJS 类型的声明 */
function dualTypeEntries(distDir: string): Plugin {
  return {
    name: "repo:dual-types",
    apply: "build",
    closeBundle() {
      const esm = resolve(distDir, "index.d.ts");
      const cjs = resolve(distDir, "index.d.cts");
      if (existsSync(esm) && !existsSync(cjs)) {
        copyFileSync(esm, cjs);
      }
    },
  };
}

/**
 * 把包名展开成“自身及其子路径”的正则。
 *
 * rollup / rolldown 的 `external` 字符串是**全文匹配**：写 "react" 不会挡住
 * automatic JSX runtime 生成的 `import ... from "react/jsx-runtime"`，
 * 于是 react 的内部实现（约 300 行，带 `require` 兼容层）会被打进库产物，
 * ESM 产物在浏览器里直接报 `require is not defined`。peer 依赖必须连子路径一起外置。
 */
function externalPatterns(names: readonly string[]): RegExp[] {
  return names.map(
    (name) => new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:/|$)`),
  );
}

export function defineLibConfig(
  options: LibConfigOptions,
  overrides: UserConfig = {},
): UserConfig {
  const pkg = JSON.parse(
    readFileSync(resolve(options.root, "package.json"), "utf8"),
  ) as {
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
  };

  // 依赖一律外置：库不打包运行时依赖，避免出现第二份 React / zod 实例
  const external = externalPatterns([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.peerDependencies ?? {}),
  ]);

  return defineConfig({
    root: options.root,
    plugins: [
      dts({
        include: ["src"],
        exclude: ["**/*.test.ts", "**/*.spec.ts"],
        tsconfigPath: resolve(options.root, "tsconfig.json"),
        // v5（unplugin-dts）用 bundleTypes 把全部声明合并成单个 index.d.ts，
        // 避免出现 `export * from './doc'` 这类无扩展名引用导致的解析失败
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
        output: {
          exports: "named",
          preserveModules: false,
        },
      },
    },
    ...overrides,
  });
}
