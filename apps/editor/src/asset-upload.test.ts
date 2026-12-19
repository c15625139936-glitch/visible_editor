/**
 * `AST-02` / `T38-a` 素材上传的顺序与失败语义（纯逻辑，注入三段依赖）。
 *
 * 重点盯的是**不该发生**的四种形状：
 * ① 空文件 / 超限 / 类型不支持 走到 begin——会留下一条 pending 行，用户看不见但库里占着；
 * ② 直传失败仍然 commit——列表里出现"已就绪"的素材，点插入 404；
 * ③ 硬猜 width/height/durationMs——`planAudioInsertion` 会拿错时长算区间，图片会按 0×0 装框；
 * ④ 缩略图失败把整个上传一起判死——素材已经传好了，少一张图不该让人重传 40MB。
 */
import { describe, expect, it } from "vitest";
import { MAX_ASSET_BYTES, planAssetUpload, uploadAsset } from "./asset-upload.ts";
import type { AssetMetadata, UploadIo } from "./asset-upload.ts";

const file = (over: Partial<{ name: string; type: string; size: number }> = {}): File => {
  const f = new File(["x"], over.name ?? "bgm.wav", { type: over.type ?? "audio/wav" });
  // jsdom 的 File 不支持自定义 size，用 defineProperty 覆盖
  Object.defineProperty(f, "size", { value: over.size ?? 2048 });
  return f;
};

/** 音频元数据：没有像素尺寸，时长可以有也可以没有 */
const AUDIO_META: AssetMetadata = { width: 0, height: 0, durationMs: 4200 };
const IMAGE_META: AssetMetadata = { width: 1920, height: 1080 };

/** 默认 readMeta：不碰浏览器 DOM，直接给固定值 */
const meta = (value: AssetMetadata | null) => async (): Promise<AssetMetadata | null> => value;

describe("上传前的判断", () => {
  it("音频 / 图片 / 视频三类放行（T38-a 起不再只收音频）", () => {
    expect(planAssetUpload({ fileName: "bgm.wav", mimeType: "audio/wav", byteSize: 2048 }).ok).toBe(true);
    expect(planAssetUpload({ fileName: "cover.png", mimeType: "image/png", byteSize: 2048 }).ok).toBe(true);
    expect(planAssetUpload({ fileName: "clip.mp4", mimeType: "video/mp4", byteSize: 2048 }).ok).toBe(true);
  });

  it("MIME 为空时按扩展名兜底（macOS 上 .mov 的 type 常是空串）", () => {
    expect(planAssetUpload({ fileName: "clip.mov", mimeType: "", byteSize: 2048 }).ok).toBe(true);
    expect(planAssetUpload({ fileName: "sheet.xlsx", mimeType: "", byteSize: 2048 }).ok).toBe(false);
  });

  it("空文件拒绝（传上去也没有内容）", () => {
    const plan = planAssetUpload({ fileName: "a.wav", mimeType: "audio/wav", byteSize: 0 });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain("0 字节");
  });

  it("超过 50MB 拒绝，理由里带实际大小", () => {
    const plan = planAssetUpload({ fileName: "big.wav", mimeType: "audio/wav", byteSize: MAX_ASSET_BYTES + 1 });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain("上限 50MB");
  });

  it("非媒体类型拒绝，并且说清收什么", () => {
    const plan = planAssetUpload({ fileName: "x.zip", mimeType: "application/zip", byteSize: 2048 });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain("只收音频 / 图片 / 视频");
  });

  it("文件名只有空格也拒（素材库里认不出它）", () => {
    expect(planAssetUpload({ fileName: "   ", mimeType: "audio/wav", byteSize: 1 }).ok).toBe(false);
  });
});

describe("三段顺序与失败语义", () => {
  const record = () => {
    const calls: string[] = [];
    return { calls };
  };

  it("happy path：begin → put → commit 依次发生，meta 带真实时长", async () => {
    const log = record();
    const io: UploadIo = {
      readMeta: meta(AUDIO_META),
      begin: async (input) => {
        log.calls.push(`begin:${input.fileName}`);
        return { ok: true, data: { assetId: "a1", uploadUrl: "https://signed" } };
      },
      commit: async (assetId, m) => {
        log.calls.push(`commit:${assetId}:${String(m.width)}x${String(m.height)}`);
        expect(m.durationMs).toBe(4200);
        return {
          ok: true,
          data: {
            id: assetId,
            projectId: "p1",
            fileName: "bgm.wav",
            mimeType: "audio/wav",
            byteSize: 2048,
            width: 0,
            height: 0,
            createdAtMs: 1,
          },
        };
      },
      putFile: async (url) => {
        log.calls.push(`put:${url}`);
        return { ok: true };
      },
    };
    const result = await uploadAsset(file(), io);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.assetId).toBe("a1");
    expect(log.calls).toEqual(["begin:bgm.wav", "put:https://signed", "commit:a1:0x0"]);
  });

  it("元数据读不出：**连 begin 都不发生**（不留 pending 孤儿行）", async () => {
    const log = record();
    const io: UploadIo = {
      readMeta: meta(null),
      begin: async () => {
        log.calls.push("begin");
        throw new Error("不该被调用");
      },
      commit: async () => {
        throw new Error("不该被调用");
      },
      putFile: async () => ({ ok: true }),
    };
    const result = await uploadAsset(file({ name: "weird.heic", type: "image/heic" }), io);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("VALIDATION");
      expect(result.error.message).toContain("weird.heic");
    }
    expect(log.calls).toEqual([]);
  });

  it("缩略图在 commit 之前上传；缩略图失败**不阻断** commit", async () => {
    const log = record();
    const io: UploadIo = {
      readMeta: meta(IMAGE_META),
      begin: async () => ({ ok: true, data: { assetId: "i1", uploadUrl: "https://signed" } }),
      putFile: async () => ({ ok: true }),
      makeThumb: async () => {
        log.calls.push("thumb");
        return new Blob(["t"], { type: "image/webp" });
      },
      putThumb: async () => {
        // 上传成功但接口报错：素材本身没毛病，不能因此判整个上传失败
        return { ok: false, status: 500 };
      },
      commit: async () => {
        log.calls.push("commit");
        return {
          ok: true,
          data: {
            id: "i1",
            projectId: "p1",
            fileName: "cover.png",
            mimeType: "image/png",
            byteSize: 2048,
            width: 1920,
            height: 1080,
            createdAtMs: 1,
          },
        };
      },
    };
    const result = await uploadAsset(file({ name: "cover.png", type: "image/png" }), io);
    expect(result.ok).toBe(true);
    // 顺序：缩略图必须在 commit 之前（否则会出现"素材在了但没图"的闪烁）
    expect(log.calls).toEqual(["thumb", "commit"]);
    // 图没传成要如实带回，界面才知道该提示"缩略图没成"
    if (result.ok) expect(result.data.thumbFailed).toBe(true);
  });

  it("生成不出缩略图（返回 null）就跳过上传，照样 commit", async () => {
    const log = record();
    const io: UploadIo = {
      readMeta: meta(IMAGE_META),
      begin: async () => ({ ok: true, data: { assetId: "i1", uploadUrl: "https://signed" } }),
      putFile: async () => ({ ok: true }),
      makeThumb: async () => null,
      putThumb: async () => {
        log.calls.push("putThumb");
        return { ok: true };
      },
      commit: async () => {
        log.calls.push("commit");
        return {
          ok: true,
          data: {
            id: "i1",
            projectId: "p1",
            fileName: "cover.png",
            mimeType: "image/png",
            byteSize: 2048,
            width: 1920,
            height: 1080,
            createdAtMs: 1,
          },
        };
      },
    };
    const result = await uploadAsset(file({ name: "cover.png", type: "image/png" }), io);
    expect(result.ok).toBe(true);
    expect(log.calls).toEqual(["commit"]);
    if (result.ok) expect(result.data.thumbFailed).toBe(true);
  });

  it("音频没有缩略图不算失败（否则每次传音频都报错）", async () => {
    const io: UploadIo = {
      readMeta: meta(AUDIO_META),
      begin: async () => ({ ok: true, data: { assetId: "a1", uploadUrl: "https://signed" } }),
      putFile: async () => ({ ok: true }),
      makeThumb: async () => null,
      putThumb: async () => ({ ok: true }),
      commit: async () => ({
        ok: true,
        data: {
          id: "a1",
          projectId: "p1",
          fileName: "bgm.wav",
          mimeType: "audio/wav",
          byteSize: 2048,
          width: 0,
          height: 0,
          createdAtMs: 1,
        },
      }),
    };
    const result = await uploadAsset(file(), io);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).not.toHaveProperty("thumbFailed");
  });

  it("直传失败：**不 commit**，错误里点明「仍是未就绪、可直接重试」", async () => {
    const log = record();
    const io: UploadIo = {
      readMeta: meta(AUDIO_META),
      begin: async () => ({ ok: true, data: { assetId: "a1", uploadUrl: "https://signed" } }),
      commit: async () => {
        log.calls.push("commit");
        throw new Error("不该被调用");
      },
      putFile: async () => ({ ok: false, status: 403 }),
    };
    const result = await uploadAsset(file(), io);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("NETWORK");
      expect(result.error.message).toContain("403");
      expect(result.error.message).toContain("重试");
    }
    expect(log.calls).toEqual([]);
  });

  it("begin 失败就直接返回：连行都没落，谈不到孤儿", async () => {
    const io: UploadIo = {
      readMeta: meta(AUDIO_META),
      begin: async () => ({ ok: false, error: { code: "CONFLICT", message: "同名已存在" } }),
      commit: async () => {
        throw new Error("不该被调用");
      },
      putFile: async () => {
        throw new Error("不该被调用");
      },
    };
    const result = await uploadAsset(file(), io);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CONFLICT");
  });

  it("commit 失败原样返回（行仍在 pending，重试安全）", async () => {
    const io: UploadIo = {
      readMeta: meta(AUDIO_META),
      begin: async () => ({ ok: true, data: { assetId: "a1", uploadUrl: "https://signed" } }),
      commit: async () => ({ ok: false, error: { code: "UNKNOWN", message: "写库失败" } }),
      putFile: async () => ({ ok: true }),
    };
    const result = await uploadAsset(file(), io);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toBe("写库失败");
  });
});
