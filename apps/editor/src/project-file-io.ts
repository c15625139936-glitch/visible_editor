/**
 * 工程文件的浏览器 I/O：下载一个文本文件、读一个用户选的文件。
 *
 * 单独一层是为了让 `TopBar` 只做"按钮 → 调这两个函数"，而单测能把它们整体替换掉
 * （jsdom 里没有真正的下载，`URL.createObjectURL` 也不保证存在）。
 *
 * 这与播放页 `still.ts` 里的 `saveBlob` 是同一种做法、**故意各留一份**：
 * 两个 app 之间互相 import 会把播放页的依赖拖进编辑器（反之亦然），
 * 为十来行代码换一个跨 app 依赖不划算。
 */
import { toArrayBuffer } from "./project-zip.ts";

export function saveJsonFile(text: string, fileName: string): void {
  saveBinaryFile(new TextEncoder().encode(text), fileName, "application/json");
}

/** 下载一段二进制（工程包用）。与 `saveJsonFile` 共用同一套 anchor 流程 */
export function saveBinaryFile(bytes: Uint8Array, fileName: string, mime: string): void {
  const blob = new Blob([toArrayBuffer(bytes)], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // 立刻 revoke 会让部分浏览器的下载取不到数据，留 5 秒
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 5000);
}

/**
 * 读用户选中的文件字节。`Blob.arrayBuffer()` 在 jsdom 里不存在，退到 FileReader。
 *
 * 一律按字节读：导入要先用**魔数**判断这是 zip 包还是单份 JSON，先当文本读会破坏二进制
 * （而且是那种"看起来能跑、遇到非 UTF-8 就乱"的坏）。
 */
export function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === "function") {
    return file.arrayBuffer().then((buffer) => new Uint8Array(buffer));
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      resolve(result instanceof ArrayBuffer ? new Uint8Array(result) : new Uint8Array());
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error("读取文件失败"));
    };
    reader.readAsArrayBuffer(file);
  });
}
