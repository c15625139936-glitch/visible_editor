/**
 * `P-07b` 工程包：JSON + 素材，打成一个 zip（真·跨账号迁移）。
 *
 * 与 `P-07a`（纯 JSON）的分工：
 * - 纯 JSON 解决"备份 / 回滚 / 跨机复现 / 进 git"——素材仍以原 URL 引用；
 * - 工程包解决"搬到另一个账号"——素材文件跟着走，导入时重新上传并改写引用。
 *
 * 三个决定：
 *
 * 1. **doc 不在包里改写 URL**。doc 里的 `src` 是 `z.url()`，写相对路径会让文档直接校验
 *    失败（`packages/schema` 不允许相对地址）。所以 `project.json` 里的 doc 保持原样，
 *    另用 `assets: [{ path, url, mime }]` 记"这个文件原来对应哪个 URL"。导入时按这张表
 *    把 URL 换成新地址——好处是纯 JSON 的读取路径完全不用改，同一个 `parseProjectFile`。
 * 2. **素材按 URL 去重**。同一张图被三个元素引用时只存一份，包里不会出现三个副本。
 * 3. **取不到的素材不阻断导出**：某张图跨域拿不到，就跳过它并如实报"有 N 个素材没进包"。
 *    打断导出等于让用户因为一张图拿不到整份作品都备份不了——那是更糟的结果。
 */
import type { Doc } from "@repo/schema";
import type { ProjectFile } from "./project-file.ts";
import { parseProjectFile } from "./project-file.ts";

/** 包内清单文件名，固定放根目录 */
export const BUNDLE_MANIFEST = "project.json";
/** 素材统一放这个目录，导入端不认包内其它位置的素材 */
export const BUNDLE_ASSET_DIR = "assets";

export interface BundleAssetRef {
  /** 包内路径，如 `assets/000-cover.png` */
  readonly path: string;
  /** 导出时素材的原始 URL；导入时按它替换 */
  readonly url: string;
  readonly mime: string;
}

export interface BundleManifest extends ProjectFile {
  readonly assets: readonly BundleAssetRef[];
}

/** 扫出文档里所有素材 URL（去重、保持出现顺序） */
export function collectAssetUrls(doc: Doc): string[] {
  const found = new Set<string>();
  const add = (value: string | undefined): void => {
    if (value !== undefined && value !== "") found.add(value);
  };
  for (const scene of doc.scenes) {
    for (const cue of scene.audio) add(cue.src);
    for (const element of scene.elements) {
      if (element.type === "image") add(element.src);
      if (element.type === "video") {
        add(element.src);
        add(element.poster);
      }
    }
  }
  return [...found];
}

const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/ogg": "ogg",
};

const ILLEGAL = /[^0-9A-Za-z._-]+/g;

function baseNameOf(url: string): string {
  // data:/blob: 解析出来的"文件名"是一串无意义的载荷（`AAAA…`、uuid），没有保留价值
  if (/^(data|blob):/i.test(url)) return "";
  let path = url;
  try {
    path = new URL(url).pathname;
  } catch {
    // data: / blob: 之类：URL 解析不了，直接落到扩展名兜底
    path = url;
  }
  const last = path.split("/").filter((part) => part !== "").pop() ?? "";
  return last.replace(ILLEGAL, "-").replace(/^\.+/, "");
}

/**
 * 包内路径：`assets/<三位序号>-<原名>`。
 *
 * 序号在前是为了**保序**：解包后目录按名字排序，就与文档里的出现顺序一致，
 * 排查"这张图对应哪个元素"时不用来回对照清单。原名保留可读部分，非法字符压成 `-`。
 */
export function bundleAssetPath(url: string, index: number, mime: string): string {
  const sequence = String(index).padStart(3, "0");
  const base = baseNameOf(url);
  const dot = base.lastIndexOf(".");
  const stem = (dot > 0 ? base.slice(0, dot) : base).slice(0, 40) || "asset";
  const extFromName = dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
  const ext = /^[a-z0-9]{1,5}$/.test(extFromName) ? extFromName : (EXT_BY_MIME[mime] ?? "bin");
  return `${BUNDLE_ASSET_DIR}/${sequence}-${stem}.${ext}`;
}

/** `project-<标题>-<YYYYMMDD-HHmm>.zip`：与纯 JSON 同一套命名，只换扩展名 */
export function bundleFileName(stem: string, stamp: string): string {
  return `project-${stem}-${stamp}.zip`;
}

export function buildBundleManifest(
  file: ProjectFile,
  assets: readonly BundleAssetRef[],
): BundleManifest {
  return { ...file, assets };
}

export function manifestText(manifest: BundleManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** 深替换：文档里凡是与旧 URL **完全相等**的字符串都换成新地址 */
export function rewriteAssetUrls(doc: Doc, mapping: ReadonlyMap<string, string>): Doc {
  const walk = (value: unknown): unknown => {
    if (typeof value === "string") return mapping.get(value) ?? value;
    if (Array.isArray(value)) return value.map(walk);
    if (value !== null && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        out[key] = walk(item);
      }
      return out;
    }
    return value;
  };
  return walk(doc) as Doc;
}

/** zip 的本地文件头魔数 `PK\x03\x04`：用它区分"用户选的是包还是单份 JSON" */
export function isZipBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
  );
}

export type BundleParse =
  | { readonly ok: true; readonly manifest: BundleManifest }
  | { readonly ok: false; readonly reason: string };

/**
 * 解析包内清单。素材二进制不在这里查——由一个单独的函数按清单取，
 * 这样"清单坏了"和"文件缺了"能给出两句不同的原因。
 */
export function parseBundleManifest(text: string): BundleParse {
  const parsed = parseProjectFile(text);
  if (!parsed.ok) return parsed;

  const raw = JSON.parse(text) as { assets?: unknown };
  const assets = raw.assets;
  if (assets === undefined) {
    // 纯 JSON 被改名成 .zip 也能走到这里：当作"没有素材"的包，不算错
    return { ok: true, manifest: { ...parsed.file, assets: [] } };
  }
  if (!Array.isArray(assets)) {
    return { ok: false, reason: "工程包里的 assets 不是数组" };
  }

  const refs: BundleAssetRef[] = [];
  for (const item of assets) {
    if (item === null || typeof item !== "object") {
      return { ok: false, reason: "工程包里的 assets 有一项不是对象" };
    }
    const entry = item as Record<string, unknown>;
    const path = entry["path"];
    const url = entry["url"];
    if (typeof path !== "string" || typeof url !== "string" || path === "" || url === "") {
      return { ok: false, reason: "工程包的 assets 有缺 path 或 url 的条目" };
    }
    refs.push({ path, url, mime: typeof entry["mime"] === "string" ? entry["mime"] : "" });
  }
  return { ok: true, manifest: { ...parsed.file, assets: refs } };
}
