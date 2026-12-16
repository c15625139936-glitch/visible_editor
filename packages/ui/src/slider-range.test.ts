/**
 * T07 滑块令牌接线（Node 用例）。
 *
 * 为什么是源码断言而不是截图：ui 包是 Node 环境（无 jsdom），仓里也没有 Storybook 的 e2e 基建。
 * 这条用例钉两件最容易悄悄失效的事：
 * ① input 必须挂 ui-range 类——不挂，range.css 的规则就是死代码（本刀之前正是这个状态）；
 * ② 粗细取值必须来自 --space-*，且 webkit / firefox 两套伪元素都要覆盖。
 * 它不是像素证据，手感仍要人眼在 Storybook 里过一遍。
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const slider = readFileSync(fileURLToPath(new URL("./components/slider.tsx", import.meta.url)), "utf8");
const rangeCss = readFileSync(fileURLToPath(new URL("./range.css", import.meta.url)), "utf8");

describe("T07 滑块受令牌控制", () => {
  it("input 挂上 ui-range 类", () => {
    expect(slider).toContain('data-role="ui-slider-range"');
    expect(slider).toContain('className="ui-range"');
  });

  it("粗细由 --space-* 族驱动，不新开一套滑块专用令牌", () => {
    // 只钉「族」不钉档位：具体用 space-1 还是 space-2 属于视觉调参，改档位不该让测试变红；
    // 真正要防的是「另开一套 --slider-* 尺寸令牌」和「写死 px」——那会让主题/密度改动失效。
    expect(rangeCss).toMatch(/var\(--space-[0-9]\)/);
    // 先剥掉注释再查禁词：range.css 头部自述就写着「这里不新增 --slider-* 族」，
    // 直接全文查会把这句声明本身判成违规（本刀实测）
    const stripped = rangeCss.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(stripped).not.toContain("--slider-");
  });

  it("webkit 与 firefox 两套伪元素都覆盖，只写一套等于只修一半浏览器", () => {
    expect(rangeCss).toContain("::-webkit-slider-thumb");
    expect(rangeCss).toContain("::-webkit-slider-runnable-track");
    expect(rangeCss).toContain("::-moz-range-thumb");
    expect(rangeCss).toContain("::-moz-range-track");
  });
});
