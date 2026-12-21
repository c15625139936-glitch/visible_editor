/**
 * 最小 zip 读写（`P-07b`）：只做工程包真正需要的两件事。
 *
 * 为什么自己写而不是上依赖：这里要的只是 store（不压缩）+ 读 deflate 两种，包体结构
 * 也就 local header / central directory / EOCD 三段。引一个库要连带它的 ESM/CJS 出口、
 * 体积与 license 一起进构建；而 zip 的规范恰好稳定到可以手写。
 *
 * 两条边界：
 * - **写**一律 store（method 0）：工程包里素材多为 JPEG/PNG/MP4，本身已压缩，再 deflate
 *   只多花 CPU 换来几个百分点；而 store 让包内字节与原始文件逐字节相同，出问题时能直接取证。
 * - **读**必须支持 deflate（method 8）：用户可能用系统「压缩」重打过包，那种是 deflate。
 *   用平台自带的 `DecompressionStream("deflate-raw")`，不引第三方 inflate。
 *
 * 不做：加密、ZIP64、分卷、注释。遇到它们直接报一句能看懂的中文，而不是产出半个包。
 */

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
/** bit 11：文件名是 UTF-8（中文文件名必须置位，否则解出来是乱码） */
const FLAG_UTF8 = 0x0800;

export interface ZipEntry {
  /** 包内路径，用 `/` 分隔，不带前导斜杠 */
  readonly path: string;
  readonly bytes: Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    crc = CRC_TABLE[(crc ^ bytes[index]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date: Date): { time: number; date: number } {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = (date.getFullYear() - 1980) << 9;
  const month = (date.getMonth() + 1) << 5;
  return { time, date: day | month | date.getDate() };
}

class ByteWriter {
  private chunks: Uint8Array[] = [];
  private length = 0;

  push(bytes: Uint8Array): void {
    this.chunks.push(bytes);
    this.length += bytes.length;
  }

  u16(value: number): void {
    this.push(Uint8Array.of(value & 0xff, (value >>> 8) & 0xff));
  }

  u32(value: number): void {
    this.push(Uint8Array.of(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff));
  }

  get offset(): number {
    return this.length;
  }

  finish(): Uint8Array {
    const out = new Uint8Array(this.length);
    let cursor = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, cursor);
      cursor += chunk.length;
    }
    return out;
  }
}

/** 写一个 zip。`now` 只影响条目时间戳，导出可复现性不依赖它 */
export function writeZip(entries: readonly ZipEntry[], now: Date = new Date()): Uint8Array {
  const { time, date } = dosDateTime(now);
  const encoder = new TextEncoder();
  const out = new ByteWriter();
  const central: { name: Uint8Array; crc: number; size: number; offset: number }[] = [];

  for (const entry of entries) {
    const name = encoder.encode(entry.path.replace(/^\/+/, ""));
    const crc = crc32(entry.bytes);
    central.push({ name, crc, size: entry.bytes.length, offset: out.offset });

    out.u32(LOCAL_SIG);
    out.u16(20);
    out.u16(FLAG_UTF8);
    out.u16(0); // method: store
    out.u16(time);
    out.u16(date);
    out.u32(crc);
    out.u32(entry.bytes.length);
    out.u32(entry.bytes.length);
    out.u16(name.length);
    out.u16(0);
    out.push(name);
    out.push(entry.bytes);
  }

  const cdStart = out.offset;
  for (const item of central) {
    out.u32(CENTRAL_SIG);
    out.u16(20);
    out.u16(20);
    out.u16(FLAG_UTF8);
    out.u16(0);
    out.u16(time);
    out.u16(date);
    out.u32(item.crc);
    out.u32(item.size);
    out.u32(item.size);
    out.u16(item.name.length);
    out.u16(0); // extra
    out.u16(0); // comment
    out.u16(0); // disk start
    out.u16(0); // internal attrs
    out.u32(0); // external attrs
    out.u32(item.offset);
    out.push(item.name);
  }
  const cdSize = out.offset - cdStart;

  out.u32(EOCD_SIG);
  out.u16(0);
  out.u16(0);
  out.u16(central.length);
  out.u16(central.length);
  out.u32(cdSize);
  out.u32(cdStart);
  out.u16(0);
  return out.finish();
}

function view(data: Uint8Array): DataView {
  return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

/**
 * 把 `Uint8Array` 收成"独占一段 ArrayBuffer"的视图。
 *
 * 用途只有一个：TS 的 `BufferSource` / `BlobPart` 要求底层是 `ArrayBuffer`，
 * 而 `Uint8Array` 的泛型可能带着 `SharedArrayBuffer`。拷贝一份最省事，代价可忽略
 * （素材本来就整段读进内存了）。
 */
export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new DecompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  void writer.write(new Uint8Array(toArrayBuffer(bytes)));
  void writer.close();
  const buffer = await new Response(stream.readable).arrayBuffer();
  return new Uint8Array(buffer);
}

/**
 * 读一个 zip。返回的顺序与包内中央目录一致。
 *
 * 只支持 store / deflate；遇到 ZIP64、加密、其它压缩方法时抛中文错——
 * 与其返回一堆看不懂的字节，不如说清"这个包我用不了，请用编辑器导出的包"。
 */
export async function readZip(data: Uint8Array): Promise<ZipEntry[]> {
  const dv = view(data);
  let eocd = -1;
  const limit = Math.max(0, data.length - 66000);
  for (let index = data.length - 22; index >= limit; index -= 1) {
    if (dv.getUint32(index, true) === EOCD_SIG) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) throw new Error("这不是一个 zip 包（找不到结尾记录）");

  const count = dv.getUint16(eocd + 10, true);
  let cursor = dv.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];

  for (let index = 0; index < count; index += 1) {
    if (dv.getUint32(cursor, true) !== CENTRAL_SIG) {
      throw new Error("zip 的中央目录坏了（条目签名对不上）");
    }
    const flags = dv.getUint16(cursor + 8, true);
    const method = dv.getUint16(cursor + 10, true);
    const compressedSize = dv.getUint32(cursor + 20, true);
    const nameLength = dv.getUint16(cursor + 28, true);
    const extraLength = dv.getUint16(cursor + 30, true);
    const commentLength = dv.getUint16(cursor + 32, true);
    const localOffset = dv.getUint32(cursor + 42, true);
    const name = decoder.decode(data.subarray(cursor + 46, cursor + 46 + nameLength));
    cursor += 46 + nameLength + extraLength + commentLength;

    if ((flags & 0x0001) !== 0) throw new Error(`zip 里的 ${name} 是加密的，读不了`);
    if (method !== 0 && method !== 8) {
      throw new Error(`zip 里的 ${name} 用了不支持的压缩方法 ${String(method)}（只支持 store / deflate）`);
    }
    if (dv.getUint32(localOffset, true) !== LOCAL_SIG) {
      throw new Error(`zip 里 ${name} 的本地头坏了`);
    }
    const localNameLength = dv.getUint16(localOffset + 26, true);
    const localExtraLength = dv.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const raw = data.subarray(dataStart, dataStart + compressedSize);
    entries.push({ path: name, bytes: method === 0 ? raw.slice() : await inflateRaw(raw) });
  }
  return entries;
}
