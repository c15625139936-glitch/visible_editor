// seed 守卫（T41 顺带修的既有缺陷）：`supabase/seed.sql` 里 docs 的 payload 必须是一份
// **当前 schema 认可的 Doc**。
//
// 为什么需要这条：真库里那份 payload 写的是 `{"schemaVersion":1,"scenes":[]}`（旧键名 +
// 缺 id/title/canvas + scenes 不满足 min(1)）。X14 之前 `toDocRecord` 是 `payload as Doc`
// 纯断言，于是这份假数据一路"读成功"；X14 把读侧换成 coerceDoc（修不动就 throw）之后，
// RLS 矩阵 5/A 立刻从 ok 变 UNKNOWN —— 只有真库跑得出来，门禁里集成用例是 skip 的。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { coerceDoc } from "@repo/schema";

// 从 packages/data/src 往上三级才是仓库根：src -> data -> packages -> root。
const SEED_URL = new URL("../../../supabase/seed.sql", import.meta.url);

describe("seed.sql 的 docs payload", () => {
  it("是当前 schema 认可的 Doc，且 coerceDoc 不需要任何修补", () => {
    const sql = readFileSync(SEED_URL, "utf8");
    // 只取 docs 那一条 insert 里的 jsonb 字面量（非贪婪，遇到第一个 `}'::jsonb` 即止）。
    const matched = sql.match(/insert into public\.docs[\s\S]*?'(\{[\s\S]*?\})'::jsonb/);
    expect(matched, "seed.sql 里找不到 docs 的 jsonb payload").not.toBeNull();
    const payload: unknown = JSON.parse((matched as RegExpMatchArray)[1] as string);

    // 不修补 = notes 必须为空：seed 是"库里本来就对"的样本，靠 coerceDoc 兜底会把
    // 种子数据的错掩盖成"读侧能修"，下次真坏的时候没人当回事。
    const { doc, notes } = coerceDoc(payload);
    expect(notes).toEqual([]);
    expect(doc.scenes.length).toBeGreaterThan(0);
  });
});
