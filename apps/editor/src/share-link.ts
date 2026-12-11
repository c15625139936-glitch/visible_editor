/**
 * 分享链接的 doc 编解码（T33）。
 *
 * 只做一件事：Doc ⇄ base64url。**必须走字节层**——直接 `btoa(JSON.stringify(doc))`
 * 会因为 doc.title 是中文（"示例演示"）而抛 InvalidCharacterError，btoa 只吃 Latin-1。
 * 产物是 base64url（+/ → -_，去尾部 =），否则 `+` 与 `=` 在 query 里会被二次编码或截断。
 */
import { parseDoc } from "@repo/schema";
import type { Doc } from "@repo/schema";

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(value: string): Uint8Array {
  const restored = value.replace(/-/g, "+").replace(/_/g, "/");
  const padding = (4 - (restored.length % 4)) % 4;
  const binary = atob(restored + "=".repeat(padding));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export function encodeDocToUrlParam(doc: Doc): string {
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(doc)));
}

/** 解码时一律过 parseDoc：链接是外部输入，不许当可信 doc 直接用 */
export function decodeDocFromUrlParam(raw: string): Doc {
  return parseDoc(JSON.parse(new TextDecoder().decode(base64UrlToBytes(raw))) as unknown);
}
