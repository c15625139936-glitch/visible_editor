/**
 * T36 分享令牌（假 client 单测）。真库独有的事（char_length 约束、partial unique 冲突、
 * “只有 owner 能建”的 RLS、service_role 绕过 RLS 读表）放集成层，这里只钉三件纯逻辑：
 * ① 令牌长度下界（EXP-08 枚举相邻令牌全部失败的第一道保险）；
 * ② isShareTokenLive 的撤回/过期判定，且不读墙钟（nowMs 由调用方给）；
 * ③ 建令牌写回的 docVersion 不被动过（分享钉在某个文档版本快照上）。
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  SHARE_SLUG_MAX_LENGTH,
  SHARE_SLUG_MIN_LENGTH,
  SHARE_TOKEN_MIN_LENGTH,
  isShareTokenLive,
  validateShareDraft,
  type ShareTokenRecord,
} from "./api";
import { createDataApi } from "./create-data-api";
import { createFakeClient } from "./testing/fake-supabase";

const NOW = 1_700_000_000_000;
const PROJECT_ID = "aaaaaaaa-0000-0000-0000-000000000001";

function record(patch: Partial<ShareTokenRecord> = {}): ShareTokenRecord {
  return {
    token: "t".repeat(SHARE_TOKEN_MIN_LENGTH),
    projectId: PROJECT_ID,
    docVersion: 3,
    createdAtMs: NOW,
    revokedAtMs: null,
    expiresAtMs: null,
    kind: "link",
    slug: null,
    downloadAllowed: true,
    ...patch,
  };
}

describe("isShareTokenLive", () => {
  it("未撤回、不限期：此刻可用", () => {
    expect(isShareTokenLive(record(), NOW)).toBe(true);
  });

  it("撤回过的永不可用，哪怕还在有效期内", () => {
    expect(isShareTokenLive(record({ revokedAtMs: NOW - 1, expiresAtMs: NOW + 10_000 }), NOW)).toBe(false);
  });

  it("到期时刻本身就算失效（> 而非 >=：不能多还一毫秒的窗口）", () => {
    const expiring = record({ expiresAtMs: NOW + 1_000 });
    expect(isShareTokenLive(expiring, NOW)).toBe(true);
    expect(isShareTokenLive(expiring, NOW + 1_000)).toBe(false);
  });

  it("撤回与过期同时存在：只看撤回即可", () => {
    expect(isShareTokenLive(record({ revokedAtMs: NOW, expiresAtMs: NOW - 5_000 }), NOW)).toBe(false);
  });
});

describe("validateShareDraft", () => {
  const SLUG = "s".repeat(SHARE_SLUG_MIN_LENGTH);

  it("link 档：不带 slug 就合法，带 slug 直接拒（slug 是公开页的凭据）", () => {
    expect(validateShareDraft({ kind: "link", expiresAtMs: NOW + 1_000 })).toBeNull();
    expect(validateShareDraft({ kind: "link", slug: SLUG })).toContain("链接档不生成 slug");
  });

  it("public 档：必须有 slug、且不许带有效期", () => {
    expect(validateShareDraft({ kind: "public", slug: SLUG })).toBeNull();
    expect(validateShareDraft({ kind: "public" })).toContain("必须带 slug");
    expect(validateShareDraft({ kind: "public", slug: SLUG, expiresAtMs: NOW + 1 })).toContain(
      "不设有效期",
    );
  });

  it("slug 长度界：下界 22 少一位就拒，上界 64 多一位就拒，两端都收", () => {
    expect(validateShareDraft({ kind: "public", slug: "s".repeat(SHARE_SLUG_MIN_LENGTH - 1) })).toContain(
      "slug 长度",
    );
    expect(validateShareDraft({ kind: "public", slug: "s".repeat(SHARE_SLUG_MAX_LENGTH + 1) })).toContain(
      "slug 长度",
    );
    expect(validateShareDraft({ kind: "public", slug: "s".repeat(SHARE_SLUG_MAX_LENGTH) })).toBeNull();
  });
});

describe("createShareToken", () => {
  it("令牌够长、钉住 docVersion、初始未撤回", async () => {
    const fake = createFakeClient();
    const api = createDataApi({ client: fake as unknown as SupabaseClient, now: () => NOW });
    const created = await api.createShareToken({ projectId: PROJECT_ID, docVersion: 7 });
    if (!created.ok) throw new Error(`建令牌失败：${JSON.stringify(created.error)}`);
    expect(created.data.token.length).toBeGreaterThanOrEqual(SHARE_TOKEN_MIN_LENGTH);
    expect(created.data.docVersion).toBe(7);
    expect(created.data.projectId).toBe(PROJECT_ID);
    expect(created.data.createdAtMs).toBe(NOW);
    expect(created.data.revokedAtMs).toBeNull();
    expect(created.data.expiresAtMs).toBeNull();
  });

  it("省略档位 = link、可下载（历史行为一字不改）", async () => {
    const fake = createFakeClient();
    const api = createDataApi({ client: fake as unknown as SupabaseClient, now: () => NOW });
    const created = await api.createShareToken({ projectId: PROJECT_ID, docVersion: 3 });
    if (!created.ok) throw new Error("建令牌失败");
    expect(created.data.kind).toBe("link");
    expect(created.data.slug).toBeNull();
    expect(created.data.downloadAllowed).toBe(true);
  });

  it("公开档：slug 落库、downloadAllowed=false 落库、expires 为 null", async () => {
    const fake = createFakeClient();
    const api = createDataApi({ client: fake as unknown as SupabaseClient, now: () => NOW });
    const slug = "a".repeat(SHARE_SLUG_MIN_LENGTH);
    const created = await api.createShareToken({
      projectId: PROJECT_ID,
      docVersion: 9,
      kind: "public",
      slug,
      downloadAllowed: false,
    });
    if (!created.ok) throw new Error(`建公开页失败：${JSON.stringify(created.error)}`);
    expect(created.data.kind).toBe("public");
    expect(created.data.slug).toBe(slug);
    expect(created.data.downloadAllowed).toBe(false);
    expect(created.data.expiresAtMs).toBeNull();
    // 公开页不限期：isShareTokenLive 对未来任意时刻都成立
    expect(isShareTokenLive(created.data, NOW + 365 * 24 * 3_600_000)).toBe(true);
  });

  it("公开档给有效期 -> VALIDATION，且一行都不写", async () => {
    const fake = createFakeClient();
    const api = createDataApi({ client: fake as unknown as SupabaseClient, now: () => NOW });
    const result = await api.createShareToken({
      projectId: PROJECT_ID,
      docVersion: 9,
      kind: "public",
      slug: "b".repeat(SHARE_SLUG_MIN_LENGTH),
      expiresAtMs: NOW + 1_000,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("VALIDATION");
  });

  it("带 expiresAtMs 建：原样带出，不被 null 覆盖", async () => {
    const fake = createFakeClient();
    const api = createDataApi({ client: fake as unknown as SupabaseClient, now: () => NOW });
    const created = await api.createShareToken({
      projectId: PROJECT_ID,
      docVersion: 2,
      expiresAtMs: NOW + 24 * 3_600_000,
    });
    if (!created.ok) throw new Error(`建令牌失败：${JSON.stringify(created.error)}`);
    expect(created.data.expiresAtMs).toBe(NOW + 24 * 3_600_000);
  });
});
