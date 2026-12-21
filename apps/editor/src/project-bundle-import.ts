/**
 * 工程包导入的编排（`P-07b`）：解包 → 把素材传回当前项目 → 改写文档里的 URL → 交回文档。
 *
 * 三个决定：
 *
 * 1. **素材先传、文档后换**。反过来的话，一旦某个素材上传失败，文档已经指向了新的
 *    （其实不存在的）地址，用户看到的是"图片全裂"，而且不知道是导入坏了还是网络坏了。
 *    这里的顺序保证：要么整份导入成立，要么一个字段都不动。
 * 2. **失败要回滚已上传的**。第 3 个素材失败时，前 2 个已经在素材库里了。留着它们等于
 *    每次失败都在素材库里堆几个没人引用的孤儿；所以失败路径会尽力删掉刚上传的那几个
 *    （删不掉也不改结论——那属于清理不彻底，不影响"文档没被改"）。
 * 3. **没有素材库就不做**：包里有素材而当前没连项目时直接拒绝，并说清原因。悄悄导入
 *    一份"素材全是别人地址"的文档，比明确失败更糟——那份作品在别人机器上是废的。
 */
import type { Doc } from "@repo/schema";
import { docIssue } from "./project-file.ts";
import { rewriteAssetUrls } from "./project-bundle.ts";
import { readProjectBundle } from "./project-bundle-io.ts";
import { toArrayBuffer } from "./project-zip.ts";

/** 宿主注入的素材库能力（`AssetsSource` 的子集，便于用例替换） */
export interface AssetSink {
  upload: (file: File) => Promise<
    { readonly ok: true; readonly data: { readonly assetId: string } } | { readonly ok: false; readonly error: { readonly message: string } }
  >;
  /** 长期公开地址（`/object/public/…`）；签名地址不能进文档 */
  urlFor: (assetId: string) => Promise<
    | { readonly ok: true; readonly data: { readonly url: string } }
    | { readonly ok: false; readonly error: { readonly message: string } }
  >;
  remove: (assetId: string) => Promise<unknown>;
}

export type BundleImport =
  | { readonly ok: true; readonly doc: Doc; readonly assetCount: number }
  | { readonly ok: false; readonly reason: string };

function baseNameOf(path: string): string {
  const last = path.split("/").pop() ?? "asset";
  return last === "" ? "asset" : last;
}

export async function importProjectBundle(
  bytes: Uint8Array,
  sink: AssetSink | null,
): Promise<BundleImport> {
  const read = await readProjectBundle(bytes);
  if (!read.ok) return read;

  const { manifest, files } = read;
  if (manifest.assets.length === 0) {
    return { ok: true, doc: manifest.doc, assetCount: 0 };
  }
  if (sink === null) {
    return {
      ok: false,
      reason: `这个工程包里有 ${String(manifest.assets.length)} 个素材，但当前没有连接项目素材库：先连上项目，或改用纯 JSON 工程`,
    };
  }

  const mapping = new Map<string, string>();
  const uploaded: string[] = [];
  const rollback = async (): Promise<void> => {
    for (const assetId of uploaded) {
      // 尽力删除：清理失败不改变"这次导入没有生效"这个结论
      await sink.remove(assetId).catch(() => undefined);
    }
  };

  for (const ref of manifest.assets) {
    const data = files.get(ref.path);
    if (data === undefined) {
      await rollback();
      return { ok: false, reason: `工程包里缺素材文件：${ref.path}` };
    }
    const file = new File([toArrayBuffer(data)], baseNameOf(ref.path), { type: ref.mime === "" ? "application/octet-stream" : ref.mime });
    const uploadedResult = await sink.upload(file);
    if (!uploadedResult.ok) {
      await rollback();
      return { ok: false, reason: `素材 ${baseNameOf(ref.path)} 上传失败：${uploadedResult.error.message}` };
    }
    uploaded.push(uploadedResult.data.assetId);
    const urlResult = await sink.urlFor(uploadedResult.data.assetId);
    if (!urlResult.ok) {
      await rollback();
      return { ok: false, reason: `素材 ${baseNameOf(ref.path)} 上传成功但取不到地址：${urlResult.error.message}` };
    }
    mapping.set(ref.url, urlResult.data.url);
  }

  const rewritten = rewriteAssetUrls(manifest.doc, mapping);
  const invalid = docIssue(rewritten);
  if (invalid !== "") {
    await rollback();
    return { ok: false, reason: `替换素材地址后文档不合法：${invalid}` };
  }
  return { ok: true, doc: rewritten, assetCount: manifest.assets.length };
}
