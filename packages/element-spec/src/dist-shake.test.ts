/**
 * 摇树回归（X09 第二出口）：从**构建产物**入口 import，断言四种元素规格的注册
 * 没有被打包器当副作用丢弃。
 *
 * 为什么走动态 import 而不是 grep 文本：minify 后 `defineElementSpec({...})`
 * 的写法会漂（属性名压缩、常量内联、变量改名），文本断言只会给出假绿/假红。
 *
 * 前置：`pnpm build`。CHG-018 已给 `@repo/element-spec#test` 加了 `build` 前置，
 * 所以走 turbo 的 `pnpm test` 会先把产物建出来；但绕过 turbo 直接 `vitest run`
 * 时这层保证就没了，所以产物缺失仍然显式报错而不是静默跳过——
 * 静默跳过等于这条回归从此不再运行。
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const distEntry = new URL("../dist/index.js", import.meta.url);

interface SpecEntry {
  type: string;
}

interface DistEntry {
  listElementSpecs: () => readonly SpecEntry[];
}

describe("element-spec 产物摇树回归", () => {
  it("从 dist 入口 import 仍拿到四种元素规格", async () => {
    expect(
      existsSync(fileURLToPath(distEntry)),
      "packages/element-spec/dist/index.js 不存在：先跑 pnpm build 再跑本用例",
    ).toBe(true);

    // 产物入口的具名导出是稳定的（index.ts 手写 re-export），这里只断言用到的那一个
    const mod = (await import(distEntry.href)) as unknown as DistEntry;
    const types = mod
      .listElementSpecs()
      .map((spec) => spec.type)
      .sort();

    expect(types).toEqual(["image", "shape", "text", "video"]);
  });
});
