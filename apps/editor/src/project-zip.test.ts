/**
 * 最小 zip 的读写（`P-07b`）。
 *
 * 重点有两处：① 写出来的东西自己读得回来（含中文文件名）；② **读得懂 deflate**——
 * 用户可能用系统「压缩」重打过包，那种是 method 8，读不了就等于"我导出的东西我自己打不开"。
 */
import { describe, expect, it } from "vitest";
import { crc32, readZip, toArrayBuffer, writeZip } from "./project-zip.ts";

/** 用平台自带的 CompressionStream 生成 deflate 段（用例里不引 node:zlib：editor 的 tsconfig 不含 node 类型） */
async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  void writer.write(new Uint8Array(toArrayBuffer(bytes)));
  void writer.close();
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

async function deflatedZip(name: string, payload: Uint8Array): Promise<Uint8Array> {
  const compressed = await deflateRaw(payload);
  const nameBytes = new TextEncoder().encode(name);
  const crc = crc32(payload);
  const local = new Uint8Array(30 + nameBytes.length + compressed.length);
  const dv = new DataView(local.buffer);
  dv.setUint32(0, 0x04034b50, true);
  dv.setUint16(4, 20, true);
  dv.setUint16(6, 0x0800, true);
  dv.setUint16(8, 8, true); // method: deflate
  dv.setUint16(10, 0, true);
  dv.setUint16(12, 0x21, true);
  dv.setUint32(14, crc, true);
  dv.setUint32(18, compressed.length, true);
  dv.setUint32(22, payload.length, true);
  dv.setUint16(26, nameBytes.length, true);
  dv.setUint16(28, 0, true);
  local.set(nameBytes, 30);
  local.set(compressed, 30 + nameBytes.length);

  const central = new Uint8Array(46 + nameBytes.length);
  const cdv = new DataView(central.buffer);
  cdv.setUint32(0, 0x02014b50, true);
  cdv.setUint16(4, 20, true);
  cdv.setUint16(6, 20, true);
  cdv.setUint16(8, 0x0800, true);
  cdv.setUint16(10, 8, true);
  cdv.setUint16(12, 0, true);
  cdv.setUint16(14, 0x21, true);
  cdv.setUint32(16, crc, true);
  cdv.setUint32(20, compressed.length, true);
  cdv.setUint32(24, payload.length, true);
  cdv.setUint16(28, nameBytes.length, true);
  cdv.setUint32(42, 0, true);
  central.set(nameBytes, 46);

  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(8, 1, true);
  edv.setUint16(10, 1, true);
  edv.setUint32(12, central.length, true);
  edv.setUint32(16, local.length, true);

  const out = new Uint8Array(local.length + central.length + eocd.length);
  out.set(local, 0);
  out.set(central, local.length);
  out.set(eocd, local.length + central.length);
  return out;
}

describe("P-07b zip 写", () => {
  it("crc32 对标准向量 123456789 = 0xCBF43926", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("往返：两条目（含中文名与二进制）逐字节一致", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255, 0x50, 0x4b]);
    const zip = writeZip([
      { path: "project.json", bytes: new TextEncoder().encode('{"kind":"ve.project"}') },
      { path: "assets/000-封面.png", bytes },
    ]);
    return readZip(zip).then((entries) => {
      expect(entries.map((entry) => entry.path)).toEqual(["project.json", "assets/000-封面.png"]);
      expect(entries[1]?.bytes).toEqual(bytes);
    });
  });

  it("写出来的是 store：包内字节与原始文件完全相同（出问题能取证）", () => {
    const payload = new TextEncoder().encode("same-bytes");
    const zip = writeZip([{ path: "a.txt", bytes: payload }]);
    // 本地头 30 字节 + 文件名 5 字节之后就是原样数据
    const dataStart = 30 + "a.txt".length;
    expect([...zip.subarray(dataStart, dataStart + payload.length)]).toEqual([...payload]);
  });
});

describe("P-07b zip 读", () => {
  it("读得懂 deflate（用户用系统「压缩」重打过包）", async () => {
    const payload = new TextEncoder().encode('{"kind":"ve.project","schemaVersion":1}');
    const zip = await deflatedZip("project.json", payload);
    const entries = await readZip(zip);
    expect(entries).toHaveLength(1);
    expect(new TextDecoder().decode(entries[0]?.bytes)).toBe(
      '{"kind":"ve.project","schemaVersion":1}',
    );
  });

  it("不是 zip：报「找不到结尾记录」，不返回半份", () => {
    return expect(readZip(new TextEncoder().encode("plain text"))).rejects.toThrow("不是一个 zip 包");
  });
});
