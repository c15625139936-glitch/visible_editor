import { describe, expect, it } from "vitest";
import { toAsset, toDocRecord, toProject, type Row } from "./rows";

// 已就绪的素材行（列名严格照 0001 + 0002：mime / size_bytes / file_name / ready_at_ms）。
const readyRow: Row = {
  id: "a1",
  project_id: "p1",
  file_name: "pixel.png",
  mime: "image/png",
  size_bytes: 1024,
  width: 800,
  height: 600,
  duration_ms: null,
  storage_path: "p1/a1/pixel.png",
  created_at_ms: 1700000000000,
  ready_at_ms: 1700000000500,
};

describe("rows 映射（D4：全仓唯一一处 snake<->camel）", () => {
  it("assets: mime->mimeType、size_bytes->byteSize、file_name->fileName", () => {
    const a = toAsset(readyRow);
    expect(a.mimeType).toBe("image/png");
    // A9.2 反证点：把 size_bytes 读成别的键，这里会得到 undefined 而非 1024。
    expect(a.byteSize).toBe(1024);
    expect(a.fileName).toBe("pixel.png");
    expect(a.width).toBe(800);
    expect(a.height).toBe(600);
    expect(a.createdAtMs).toBe(1700000000000);
  });

  it("duration_ms 为 null 时省略 durationMs 键；为数值时透传", () => {
    expect("durationMs" in toAsset(readyRow)).toBe(false);
    expect(toAsset({ ...readyRow, duration_ms: 5000 }).durationMs).toBe(5000);
  });

  it("ready_at_ms / storage_path 不进 Asset 契约", () => {
    const a = toAsset(readyRow) as Record<string, unknown>;
    expect("ready_at_ms" in a).toBe(false);
    expect("readyAtMs" in a).toBe(false);
    expect("storage_path" in a).toBe(false);
    expect("storagePath" in a).toBe(false);
  });

  it("projects: canvas jsonb 透传、updated_at_ms->updatedAtMs", () => {
    const p = toProject({ id: "p1", name: "N", canvas: { width: 1920, height: 1080 }, updated_at_ms: 5 });
    expect(p.canvas).toEqual({ width: 1920, height: 1080 });
    expect(p.updatedAtMs).toBe(5);
  });

  it("docs: payload->doc、project_id->projectId", () => {
    const d = toDocRecord({ project_id: "p1", version: 3, payload: { sentinel: true }, updated_at_ms: 9 });
    expect(d.projectId).toBe("p1");
    expect(d.version).toBe(3);
    expect(d.updatedAtMs).toBe(9);
    expect(d.doc).toEqual({ sentinel: true });
  });
});
