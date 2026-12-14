/** T15-b 框选几何：五个判据都可在纯函数里判，不用起浏览器。 */
import { describe, expect, it } from "vitest";
import { idsWithinMarquee, marqueeRect } from "./marquee.ts";

const items = [
  { id: "a", x: 0, y: 0, width: 100, height: 50 },
  { id: "b", x: 120, y: 0, width: 100, height: 50 },
  { id: "c", x: 0, y: 80, width: 100, height: 50 },
];

describe("T15-b 框选几何", () => {
  it("marqueeRect 规范化：反向拖拽也得到正宽高", () => {
    expect(marqueeRect({ x: 40, y: 30 }, { x: 10, y: 5 })).toEqual({
      x: 10,
      y: 5,
      width: 30,
      height: 25,
    });
  });

  it("完全圈住的元素命中，按 items 顺序返回", () => {
    expect(idsWithinMarquee({ x: -5, y: -5, width: 110, height: 140 }, items)).toEqual(["a", "c"]);
  });

  it("部分交叠也算命中（接触式框选）", () => {
    expect(idsWithinMarquee({ x: 90, y: 10, width: 60, height: 20 }, items)).toEqual(["a", "b"]);
  });

  it("只相切不算命中（交叠面积为 0）", () => {
    expect(idsWithinMarquee({ x: 100, y: 0, width: 20, height: 50 }, items)).toEqual([]);
  });

  it("空框与完全在外都不命中", () => {
    expect(idsWithinMarquee({ x: 0, y: 0, width: 0, height: 0 }, items)).toEqual([]);
    expect(idsWithinMarquee({ x: 500, y: 500, width: 10, height: 10 }, items)).toEqual([]);
  });
});
