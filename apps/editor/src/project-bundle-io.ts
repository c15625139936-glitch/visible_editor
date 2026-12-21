/**
 * 工程包的读写编排（`P-07b`）：取素材 → 打 zip；解 zip → 校验 → 交回清单与文件。
 *
 * 这一层只做"文件"的事，**不碰上传**：导入时素材要传回当前项目的素材库，那是
 * `AssetsSource` 的事（界面上没有素材库就没有这条能力），所以两件事分开，
 * 出错时能分清是"包坏了"还是"上传失败了"。
 */
import type { Doc } from "@repo/schema";
import { buildProjectFile, projectFileStem, projectFileStamp } from "./project-file.ts";
import {
  BUNDLE_MANIFEST,
  buildBundleManifest,
  bundleAssetPath,
  bundleFileName,
  collectAssetUrls,
  isZipBytes,
  manifestText,
  parseBundleManifest,
} from "./project-bundle.ts";
import type { BundleAssetRef, BundleManifest } from "./project-bundle.ts";
import { readZip, writeZip } from "./project-zip.ts";

export interface SkippedAsset {
  readonly url: string;
  readonly reason: string;
}

export interface ExportBundleResult {
  readonly fileName: string;
  readonly bytes: Uint8Array;
  /** 真进了包的素材数量 */
  readonly included: number;
  /** 没进包的（跨域、404、超限），如实报给用户 */
  readonly skipped: readonly SkippedAsset[];
}

export interface FetchedAsset {
  readonly bytes: Uint8Array;
  readonly mime: string;
}

/** 默认取素材的方式：浏览器 fetch。测试注入，不在用例里打真网络 */
export type FetchAsset = (url: string) => Promise<FetchedAsset>;

export async function defaultFetchAsset(url: string): Promise<FetchedAsset> {
  const response = await fetch(url, { credentials: "omit" });
  if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
  const buffer = await response.arrayBuffer();
  return {
    bytes: new Uint8Array(buffer),
    mime: (response.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "",
  };
}

/**
 * 打一个工程包。**素材取不到不阻断导出**：如实记进 `skipped`，其余照常打包。
 *
 * 理由：用户要的是"把作品带走"，一张跨域图拿不到就让整次导出失败，等于用一个小问题
 * 拦住了备份这件事。反过来，悄悄漏掉更糟——所以 `skipped` 会显示在界面上。
 */
export async function buildProjectBundle(
  doc: Doc,
  nowMs: number,
  fetchAsset: FetchAsset = defaultFetchAsset,
): Promise<ExportBundleResult> {
  const urls = collectAssetUrls(doc);
  const refs: BundleAssetRef[] = [];
  const entries: { path: string; bytes: Uint8Array }[] = [];
  const skipped: SkippedAsset[] = [];

  for (const [index, url] of urls.entries()) {
    let fetched: FetchedAsset;
    try {
      fetched = await fetchAsset(url);
    } catch (error) {
      skipped.push({ url, reason: error instanceof Error ? error.message : String(error) });
      continue;
    }
    const path = bundleAssetPath(url, index, fetched.mime);
    refs.push({ path, url, mime: fetched.mime });
    entries.push({ path, bytes: fetched.bytes });
  }

  const manifest = buildBundleManifest(buildProjectFile(doc, nowMs), refs);
  const encoder = new TextEncoder();
  const zip = writeZip(
    [{ path: BUNDLE_MANIFEST, bytes: encoder.encode(manifestText(manifest)) }, ...entries],
    new Date(nowMs),
  );

  return {
    fileName: bundleFileName(projectFileStem(doc.title), projectFileStamp(nowMs)),
    bytes: zip,
    included: refs.length,
    skipped,
  };
}

export type ReadBundleResult =
  | {
      readonly ok: true;
      readonly manifest: BundleManifest;
      /** 包内路径 → 字节；用于上传。清单里没列的文件不会出现在这里 */
      readonly files: ReadonlyMap<string, Uint8Array>;
    }
  | { readonly ok: false; readonly reason: string };

/**
 * 解包并校验。检查清单里每个素材路径都真有对应文件——缺文件时必须在**上传之前**发现，
 * 否则会写出半份作品（一部分素材换了新地址、另一部分还指向原作者的 URL）。
 */
export async function readProjectBundle(bytes: Uint8Array): Promise<ReadBundleResult> {
  if (!isZipBytes(bytes)) {
    return { ok: false, reason: "这不是工程包：文件头不是 zip（纯 JSON 工程请用「导入工程」）" };
  }
  let entries: { path: string; bytes: Uint8Array }[];
  try {
    entries = await readZip(bytes);
  } catch (error) {
    return { ok: false, reason: `读取工程包失败：${error instanceof Error ? error.message : String(error)}` };
  }

  const manifestEntry = entries.find((entry) => entry.path === BUNDLE_MANIFEST);
  if (manifestEntry === undefined) {
    return { ok: false, reason: `工程包里没有 ${BUNDLE_MANIFEST}（可能是普通压缩包，而不是编辑器导出的工程包）` };
  }

  const parsed = parseBundleManifest(new TextDecoder().decode(manifestEntry.bytes));
  if (!parsed.ok) return parsed;

  const files = new Map<string, Uint8Array>();
  for (const entry of entries) {
    if (entry.path !== BUNDLE_MANIFEST) files.set(entry.path, entry.bytes);
  }
  for (const ref of parsed.manifest.assets) {
    if (!files.has(ref.path)) {
      return { ok: false, reason: `工程包里缺素材文件：${ref.path}` };
    }
  }
  return { ok: true, manifest: parsed.manifest, files };
}
