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
export function saveJsonFile(text: string, fileName: string): void {
  const blob = new Blob([text], { type: "application/json" });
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

/** 读用户选中的文件文本。`Blob.text()` 不在老 jsdom 里，退到 FileReader */
export function readTextFile(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === "string" ? reader.result : "");
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error("读取文件失败"));
    };
    reader.readAsText(file);
  });
}
