/**
 * dev 期把 `@repo/*` 指到源码，而不是各包的 `dist/`。
 *
 * 为什么需要它（T61-d 的根因）：所有 workspace 包的 `package.json` 只暴露 `./dist`，
 * 所以 `apps/*` 里 `import ... from "@repo/data"`（含动态 import）在 dev server 里加载的是
 * **上一次 build 的产物**。拉到一个改了包的提交、只重启 vite 不重建包，页面跑的就是旧逻辑——
 * T61 就是这样在 Mac 上出现「源码写着 `kind` 兜底、页面却报 `kind=undefined`」（浏览器里是
 * T61 之前的 `toShareTokenRecord`），而单测/门禁全绿，因为单测直接 import src。
 *
 * **只别名"直接依赖"是不够的（T65 的返工）**：编辑器只列了 `@repo/editor-ui`，而渲染器是
 * `editor-ui → @repo/renderer` 的**传递依赖**；于是画布吃的是 renderer 的旧 dist，面板已经
 * 是新的 src——同一屏里两代代码，表现成"改了渲染器、界面毫无变化"。所以这里做传递闭包：
 * 从 app 的依赖出发，把 `@repo/*` 的依赖再展开，`packages/<包名>/package.json` 里声明过的都算。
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
/** 依赖图很浅（app → 包 → 包），超过这个层数说明出现了环，直接停手 */
const MAX_DEPTH = 8;

interface PackageManifest {
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
}

/** 一份 package.json 里的 `@repo/*` 依赖，已去掉 scope 前缀并排序 */
function repoDepsOf(manifest: PackageManifest): string[] {
  return [
    ...new Set([
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
    ]),
  ]
    .filter((name) => name.startsWith(SCOPE))
    .map((name) => name.slice(SCOPE.length))
    .sort();
}

export interface WorkspaceSrcAliases {
  readonly alias: Alias[];
  /** 开了别名的包名（已排序，日志用） */
  readonly aliased: string[];
  /** 有依赖但没有 `src/index.ts` 的包（纯 CSS 之类的入口，不造不存在的别名） */
  readonly skipped: string[];
  /** 直接写在该 app 的 package.json 里的那些（其余来自传递依赖） */
  readonly direct: string[];
}

/**
 * 把 app 的 `@repo/*` 依赖展开成**传递闭包**，并为每个包生成裸包名与子路径两条别名。
 *
 * 纯函数式入口：不碰 vite 的生命周期，便于单测直接喂一个 manifest 路径验结果。
 */
export function workspaceSrcAliases(appPackageJsonUrl: string | URL): WorkspaceSrcAliases {
  // 两种入参都收：vite 侧给 URL（`new URL("./package.json", import.meta.url)`），
  // 单测侧给普通路径（jsdom 里 `import.meta.url` 是 http://，转不了 file URL）
  const manifestPath =
    typeof appPackageJsonUrl === "string" && !appPackageJsonUrl.startsWith("file:")
      ? resolve(appPackageJsonUrl)
      : fileURLToPath(appPackageJsonUrl);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as PackageManifest;
  const direct = repoDepsOf(manifest);

  const seen = new Set<string>(direct);
  let frontier = [...direct];
  for (let depth = 0; depth < MAX_DEPTH && frontier.length > 0; depth += 1) {
    const next: string[] = [];
    for (const name of frontier) {
      const manifestFile = resolve(PACKAGES_DIR, name, "package.json");
      if (!existsSync(manifestFile)) continue;
      const child = JSON.parse(readFileSync(manifestFile, "utf8")) as PackageManifest;
      for (const dep of repoDepsOf(child)) {
        if (seen.has(dep)) continue;
        seen.add(dep);
        next.push(dep);
      }
    }
    frontier = next;
  }

  const names = [...seen].sort();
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
  return { alias, aliased, skipped, direct };
}

/**
 * @param appPackageJsonUrl 调用方传 `new URL("./package.json", import.meta.url)`，
 *   用它列出这个 app 的 `@repo/*` 依赖及其传递依赖。
 */
export function workspaceSrc(appPackageJsonUrl: string | URL): Plugin {
  const { alias, aliased, skipped, direct } = workspaceSrcAliases(appPackageJsonUrl);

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
        `[ve] dev 直连源码：${String(aliased.length)} 个 @repo 包（直接 ${String(direct.length)} + 传递 ${String(aliased.length - direct.length)}）：${aliased.join(", ")}` +
          (skipped.length > 0 ? `；跳过无 src/index.ts 的：${skipped.join(", ")}` : ""),
      );
    },
  };
}
