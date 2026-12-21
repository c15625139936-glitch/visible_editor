/**
 * T36-c 分享两条路的纯逻辑。只钉「文案与 URL 不许把两种链接混成一种」，
 * 真正的建令牌请求在 share-token.test.tsx 里钉接线。
 */
import { describe, expect, it } from "vitest";
import type { AutosaveStatus } from "@repo/data";
import {
  SHARE_SLUG_LENGTH,
  SHARE_TIERS,
  SHARE_LABEL,
  SHARE_TOKEN_TTL_MS,
  SHARE_LOCAL_LABEL,
  SHARE_REVOKE_LABEL,
  SHARE_REVOKED_NOTE,
  formatExpiresAt,
  liveTokenNote,
  localPreviewUrl,
  shareBlocker,
  shareButtonLabel,
  shareCreatedNote,
  shareExpiresAt,
  shareModeOf,
  shareUrl,
  shortToken,
  createShareSlug,
  livePublicNote,
  publicShareUrl,
  shareCreatedNoteFor,
} from "./share-flow.ts";

function status(state: AutosaveStatus["state"]): AutosaveStatus {
  return { state };
}

describe("shareUrl / localPreviewUrl", () => {
  it("令牌链接用 ?s=，且不夹带 ?doc=", () => {
    const url = shareUrl("http://localhost:5174/", "abc-DEF_123");
    expect(url).toBe("http://localhost:5174/?s=abc-DEF_123");
    expect(url).not.toContain("doc=");
  });

  it("本地预览链接用 ?doc=，且不夹带 ?s=", () => {
    const url = localPreviewUrl("http://localhost:5174", "QUJD");
    expect(url).toBe("http://localhost:5174/?doc=QUJD");
    expect(url).not.toContain("s=");
  });

  it("两句话必须肉眼可分（回落态不能冒充分享链接）", () => {
    expect(shareButtonLabel("token")).toBe(SHARE_LABEL);
    expect(shareButtonLabel("local")).toBe(SHARE_LOCAL_LABEL);
    expect(SHARE_LOCAL_LABEL).toContain("未分享");
    expect(SHARE_LOCAL_LABEL).not.toBe(SHARE_LABEL);
  });
});

describe("shareBlocker", () => {
  it("saved + 已有版本：放行", () => {
    expect(shareBlocker(status("saved"), 3)).toBeNull();
  });

  it("idle + 已有版本：也放行（打开文档还没改过，基线是 hydrate 拿到的）", () => {
    expect(shareBlocker(status("idle"), 3)).toBeNull();
  });

  it("版本为 0：先拦住，别建一条钉在空版本的令牌", () => {
    expect(shareBlocker(status("saved"), 0)).toContain("还没在云端建行");
  });

  it("pending / saving：等这次保存完成，不许拷上一版", () => {
    expect(shareBlocker(status("pending"), 3)).toContain("等这次保存完成");
    expect(shareBlocker(status("saving"), 3)).toContain("等这次保存完成");
  });

  it("冲突与离线优先于「等保存」：它们不会自己好", () => {
    expect(shareBlocker(status("conflict"), 3)).toContain("保存冲突");
    expect(shareBlocker(status("offline"), 3)).toContain("离线");
  });

  it("没有保存会话：明说只能走本地预览", () => {
    expect(shareBlocker(null, 0)).toContain("本地预览链接");
  });
});

describe("T36-e 分享按钮三态", () => {
  it("无注入 -> local；有注入无令牌 -> token；有令牌 -> revoke", () => {
    expect(shareModeOf(false, false)).toBe("local");
    expect(shareModeOf(false, true)).toBe("local");
    expect(shareModeOf(true, false)).toBe("token");
    expect(shareModeOf(true, true)).toBe("revoke");
  });

  it("三句文案互不相同（撤回态不能被读成「再生成一条」）", () => {
    expect(shareButtonLabel("revoke")).toBe(SHARE_REVOKE_LABEL);
    expect(SHARE_REVOKE_LABEL).not.toBe(SHARE_LABEL);
    expect(SHARE_REVOKE_LABEL).not.toBe(SHARE_LOCAL_LABEL);
    expect(SHARE_REVOKE_LABEL).toContain("撤回");
  });

  it("短号只留头尾，且说明里带钉住的版本", () => {
    const token = "a".repeat(68) + "1234";
    expect(shortToken(token)).toBe("aaaa…1234");
    expect(liveTokenNote(token, 7, null)).toContain("v7");
    expect(liveTokenNote(token, 7, null)).not.toContain(token);
  });

  it("限时链接说明里带到期时刻；旧链接（不限期）必须直说，不能伪装成 7 天", () => {
    const token = "a".repeat(68) + "1234";
    const expiring = liveTokenNote(token, 7, 1_700_000_000_000);
    expect(expiring).toContain("有效期至");
    expect(expiring).toContain(formatExpiresAt(1_700_000_000_000));
    // 到期时刻的格式固定到分钟：yyyy-MM-dd HH:mm，本地时区
    expect(formatExpiresAt(1_700_000_000_000)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

    const legacy = liveTokenNote(token, 7, null);
    expect(legacy).toContain("不限期");
    expect(legacy).not.toContain("有效期至");
  });

  it("新链接默认 7 天：TTL 是 7×24h，且到期时刻 = 现在 + TTL", () => {
    expect(SHARE_TOKEN_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(shareExpiresAt(1_000)).toBe(1_000 + SHARE_TOKEN_TTL_MS);
    const note = shareCreatedNote(3, 1_000 + SHARE_TOKEN_TTL_MS);
    expect(note).toContain("v3");
    expect(note).toContain("有效期至");
    expect(note).toContain("撤回");
  });

  it("撤回之后的反馈必须说明旧链接会失效（内联告知它就是功能）", () => {
    expect(SHARE_REVOKED_NOTE).toContain("失效");
  });
});

/* ===================================================================
   T61 = P-04：两档 + 下载开关
   =================================================================== */

describe("createShareSlug", () => {
  it("长度固定 26、字母表只有 0-9a-z，且不含 i/l/o/u（抄写与口头传达不混）", () => {
    let seed = 0;
    const slug = createShareSlug((length) => {
      // 递增字节：覆盖字母表里靠后的符号，而不是全落在头几个
      const bytes = new Uint8Array(length);
      for (let index = 0; index < length; index += 1) bytes[index] = (seed += 7) % 256;
      return bytes;
    });
    expect(slug.length).toBe(SHARE_SLUG_LENGTH);
    expect(slug.length).toBe(26);
    expect(slug).toMatch(/^[0-9a-z]{26}$/);
    for (const banned of ["i", "l", "o", "u"]) expect(slug.includes(banned)).toBe(false);
  });

  it("随机源给不够就直接抛错，不补齐：长度就是这条凭据的强度", () => {
    expect(() => createShareSlug((length) => new Uint8Array(length - 1))).toThrow(/25 字节/);
  });

  it("两次生成不会撞成同一个（同一张表里 slug 唯一索引会炸，但先别自己撞）", () => {
    let counter = 0;
    const next = (length: number): Uint8Array => {
      const bytes = new Uint8Array(length);
      bytes.fill((counter += 1) % 256);
      return bytes;
    };
    expect(createShareSlug(next)).not.toBe(createShareSlug(next));
  });
});

describe("publicShareUrl", () => {
  it("公开页入口是 ?p=，绝不出现 ?s= 或 ?doc=", () => {
    const url = publicShareUrl("http://localhost:5274/", "abcdefghjkmnpqrstvwxyz0123");
    expect(url).toBe("http://localhost:5274/?p=abcdefghjkmnpqrstvwxyz0123");
    expect(url).not.toContain("?s=");
    expect(url).not.toContain("doc=");
    // 基址末尾斜杠不能叠成 //
    expect(publicShareUrl("http://localhost:5274", "abc")).toBe("http://localhost:5274/?p=abc");
  });
});

describe("SHARE_TIERS", () => {
  it("两档、顺序固定（link 在前，默认档），每档都有 label 与 note", () => {
    expect(SHARE_TIERS.length).toBe(2);
    expect(SHARE_TIERS[0]!.value).toBe("link");
    expect(SHARE_TIERS[1]!.value).toBe("public");
    for (const tier of SHARE_TIERS) {
      expect(tier.label.length).toBeGreaterThan(0);
      expect(tier.note.length).toBeGreaterThan(8);
    }
    expect(SHARE_TIERS[1]!.note).toContain("不被搜索引擎收录");
  });
});

describe("shareCreatedNoteFor", () => {
  it("公开页的反馈里不许出现「有效期至」（它没有 TTL）", () => {
    const note = shareCreatedNoteFor({
      tier: "public",
      docVersion: 7,
      expiresAtMs: null,
      slug: "abcdefghjkmnpqrstvwxyz0123",
      downloadAllowed: true,
    });
    expect(note).toContain("v7");
    expect(note).toContain("不限期");
    expect(note).not.toContain("有效期至");
    expect(note).toContain("允许下载");
  });

  it("公开页反馈里必须带地址（给了 playerBase 时）：地址才是这一档的交付物", () => {
    const note = shareCreatedNoteFor({
      tier: "public",
      docVersion: 7,
      expiresAtMs: null,
      slug: "abcdefghjkmnpqrstvwxyz0123",
      downloadAllowed: true,
      playerBase: "http://localhost:5274/",
    });
    expect(note).toContain("http://localhost:5274/?p=abcdefghjkmnpqrstvwxyz0123");
    expect(note).toContain("v7");
  });

  it("链接档带到期时刻，并写明关掉下载的后果", () => {
    const expiresAtMs = Date.UTC(2026, 11, 28, 10, 0, 0);
    const note = shareCreatedNoteFor({
      tier: "link",
      docVersion: 3,
      expiresAtMs,
      slug: null,
      downloadAllowed: false,
    });
    expect(note).toContain("有效期至");
    expect(note).toContain(formatExpiresAt(expiresAtMs));
    expect(note).toContain("已关闭下载");
  });
});

describe("livePublicNote", () => {
  it("生效说明里给的是可点的地址，而不是令牌", () => {
    const note = livePublicNote("http://localhost:5274/", "abcdefghjkmnpqrstvwxyz0123", 5);
    expect(note).toContain("http://localhost:5274/?p=abcdefghjkmnpqrstvwxyz0123");
    expect(note).toContain("v5");
    expect(note).not.toContain("?s=");
  });
});
