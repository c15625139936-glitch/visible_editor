/**
 * dev 期把 `@repo/*` 指到源码，而不是各包的 `dist/`。
 *
 * 为什么需要它（T61-d 的根因）：所有 workspace 包的 `package.json` 只暴露 `./dist`，
 * 所以 `apps/*` 里 `import ... from "@repo/data"`（含动态 import）在 dev server 里加载的是
 * **上一次 build 的产物**。拉到一个改了包的提交、只重启 vite 不重建包，页面跑的就是旧逻辑——
 * T61 就是这样在 Mac 上出现「源码写着 `kind` 兜底、页面却报 `kind=undefined`」（浏览器里是
 * T61 之前的 `toShareTokenRecord`），而单测/门禁全绿，因为单测直接 import src。
 *
 * 为什么放在 configs/ 而不是做成 workspace 包：同 vite.lib.ts，它只被各 app 的 vite.config.ts
 * 消费，不产生运行时产物，做成包要多维护一套自身 exports/types。
 *
 * 为什么只在 dev server 生效（apply: serve 且排除 test）：生产构建必须仍然吃 `dist`，
 * 那是各包对外发布的形态；dev 用 src 只是为了让「改了就生效」，不能让两边行为混起来。
 *
 * 为什么不改各包的 exports 加 `development` 条件：Vite 确实支持，但 pnpm 的 workspace
 * 解析、publint/attw 的导出检查、以及 storybook/e2e 各自的解析器都要跟着对齐；一处 alias
 * 只影响 dev server，代价面最小。
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Alias, Plugin } from "vite";

const SCOPE = "@repo/";
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGES_DIR = resolve(REPO_ROOT, "packages");

interface PackageManifest {
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
}

/**
 * @param appPackageJsonUrl 调用方传 `new URL("./package.json", import.meta.url)`，
 *   用它列出这个 app 真正依赖的 `@repo/*`，不给全仓包一股脑开别名。
 */
export function workspaceSrc(appPackageJsonUrl: string | URL): Plugin {
  const manifestPath = fileURLToPath(appPackageJsonUrl);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as PackageManifest;
  const names = [
    ...new Set([
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
    ]),
  ]
    .filter((name) => name.startsWith(SCOPE))
    .map((name) => name.slice(SCOPE.length))
    .sort();

  const alias: Alias[] = [];
  const aliased: string[] = [];
  const skipped: string[] = [];
  for (const name of names) {
    const file = resolve(PACKAGES_DIR, name, "src/index.ts");
    if (!existsSync(file)) {
      // 只有非 TS 入口（纯 CSS 之类的包）就跳过，不要造一个指向不存在文件的别名
      skipped.push(name);
      continue;
    }
    // 裸包名 → src/index.ts（`@repo/data`）
    alias.push({ find: new RegExp(`^${SCOPE}${name}$`), replacement: file });
    // 子路径 → src 下同名文件（`@repo/ui/tokens.css` → packages/ui/src/tokens.css）
    alias.push({
      find: new RegExp(`^${SCOPE}${name}/(.*)$`),
      replacement: `${resolve(PACKAGES_DIR, name, "src")}/$1`,
    });
    aliased.push(name);
  }

  return {
    name: "ve:workspace-dev-src",
    // test（vitest）不套用：单测本来就 import `../src`，让它们继续按 dist 解析，
    // 免得多出一层「测试跑的是哪份代码」的歧义
    apply: (_config, env) => env.command === "serve" && env.mode !== "test",
    enforce: "pre",
    config: () => ({ resolve: { alias } }),
    configResolved() {
      // 一行数字，dev server 启动时就能确认「这条别名真的生效了」
      // eslint-disable-next-line no-console
      console.log(
        `[ve] dev 直连源码：${String(aliased.length)} 个 @repo 包（${aliased.join(", ")}）` +
          (skipped.length > 0 ? `；跳过无 src/index.ts 的：${skipped.join(", ")}` : ""),
      );
    },
  };
}
