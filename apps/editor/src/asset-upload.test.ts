/**
 * `AST-02` 素材上传的顺序与失败语义（纯逻辑，注入三段依赖）。
 *
 * 重点盯的是**不该发生**的三种形状：
 * ① 空文件 / 超限 / 非音频 走到 begin——会留下一条 pending 行，用户看不见但库里占着；
 * ② 直传失败仍然 commit——列表里出现"已就绪"的素材，点插入 404；
 * ③ 硬猜 durationMs——`planAudioInsertion` 会拿错时长去算插入区间。
 */
import { describe, expect, it } from "vitest";
import { MAX_ASSET_BYTES, planAssetUpload, uploadAsset } from "./asset-upload.ts";
import type { UploadIo } from "./asset-upload.ts";

const file = (over: Partial<{ name: string; type: string; size: number }> = {}): File => {
  const f = new File(["x"], over.name ?? "bgm.wav", { type: over.type ?? "audio/wav" });
  // jsdom 的 File 不支持自定义 size，用 defineProperty 覆盖
  Object.defineProperty(f, "size", { value: over.size ?? 2048 });
  return f;
};

describe("上传前的判断", () => {
  it("正常音频放行", () => {
    expect(planAssetUpload({ fileName: "bgm.wav", mimeType: "audio/wav", byteSize: 2048 }).ok).toBe(true);
  });

  it("空文件拒绝（传上去也没有声音）", () => {
    const plan = planAssetUpload({ fileName: "a.wav", mimeType: "audio/wav", byteSize: 0 });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain("0 字节");
  });

  it("超过 50MB 拒绝，理由里带实际大小", () => {
    const plan = planAssetUpload({ fileName: "big.wav", mimeType: "audio/wav", byteSize: MAX_ASSET_BYTES + 1 });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain("上限 50MB");
  });

  it("非音频拒绝，并且说清为什么现在不收", () => {
    const plan = planAssetUpload({ fileName: "x.png", mimeType: "image/png", byteSize: 2048 });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain("只收音频");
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

  it("happy path：begin → put → commit 依次发生，meta 里不猜时长", async () => {
    const log = record();
    const io: UploadIo = {
      begin: async (input) => {
        log.calls.push(`begin:${input.fileName}`);
        return { ok: true, data: { assetId: "a1", uploadUrl: "https://signed" } };
      },
      commit: async (assetId, meta) => {
        log.calls.push(`commit:${assetId}:${String(meta.width)}x${String(meta.height)}`);
        expect(meta).not.toHaveProperty("durationMs");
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

  it("直传失败：**不 commit**，错误里点明「仍是未就绪、可直接重试」", async () => {
    const log = record();
    const io: UploadIo = {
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
      begin: async () => ({ ok: true, data: { assetId: "a1", uploadUrl: "https://signed" } }),
      commit: async () => ({ ok: false, error: { code: "UNKNOWN", message: "写库失败" } }),
      putFile: async () => ({ ok: true }),
    };
    const result = await uploadAsset(file(), io);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toBe("写库失败");
  });
});
