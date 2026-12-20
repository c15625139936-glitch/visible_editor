/**
 * T56：播放页基址可配置。
 *
 * 背景：这里原先写死 `http://localhost:5174`，而并行 worktree / e2e 用 5274 ——
 * 复制出来的预览链接指向没人监听的端口，用户看到的是"打不开"而不是"端口不对"。
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_PLAYER_BASE, resolvePlayerBase } from "./player-base.ts";

describe("T56 播放页基址", () => {
  it("没给环境变量时回落到 5174（老行为不变）", () => {
    expect(resolvePlayerBase({})).toBe(DEFAULT_PLAYER_BASE);
    expect(resolvePlayerBase({ VITE_PLAYER_BASE: undefined })).toBe("http://localhost:5174");
  });

  it("给了就用它", () => {
    expect(resolvePlayerBase({ VITE_PLAYER_BASE: "http://localhost:5274" })).toBe(
      "http://localhost:5274",
    );
    expect(resolvePlayerBase({ VITE_PLAYER_BASE: "https://play.example.com" })).toBe(
      "https://play.example.com",
    );
  });

  it("空串 / 纯空白当没给", () => {
    expect(resolvePlayerBase({ VITE_PLAYER_BASE: "" })).toBe(DEFAULT_PLAYER_BASE);
    expect(resolvePlayerBase({ VITE_PLAYER_BASE: "   " })).toBe(DEFAULT_PLAYER_BASE);
  });

  it("去掉尾部斜杠（否则拼出 //?doc=）", () => {
    expect(resolvePlayerBase({ VITE_PLAYER_BASE: "http://localhost:5274/" })).toBe(
      "http://localhost:5274",
    );
    expect(resolvePlayerBase({ VITE_PLAYER_BASE: "http://localhost:5274///" })).toBe(
      "http://localhost:5274",
    );
  });
});
