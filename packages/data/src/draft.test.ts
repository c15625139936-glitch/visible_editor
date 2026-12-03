import type { Doc } from "@repo/schema";
import { describe, expect, it } from "vitest";
import {
  clearDraft,
  draftKey,
  readDraft,
  writeDraft,
  type StorageLike,
} from "./draft";

const doc = { version: 1, id: "d", title: "t" } as unknown as Doc;

function makeStorage(): StorageLike & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

describe("draft 存储键与读写（D7/D9）", () => {
  it("键带 projectId：autosave:{projectId}", () => {
    expect(draftKey("p1")).toBe("autosave:p1");
    // 不同项目键不同——否则切项目会把 A 草稿恢复进 B。
    expect(draftKey("p1")).not.toBe(draftKey("p2"));
  });

  it("write → read 往返一致", () => {
    const storage = makeStorage();
    writeDraft(storage, "p1", { doc, baseVersion: 3, savedAtMs: 999 });
    const back = readDraft(storage, "p1");
    expect(back).not.toBeNull();
    expect(back?.baseVersion).toBe(3);
    expect(back?.savedAtMs).toBe(999);
    expect(back?.doc).toEqual(doc);
  });

  it("无键返回 null", () => {
    expect(readDraft(makeStorage(), "nope")).toBeNull();
  });

  it("非法 JSON 当作无草稿返回 null，不抛", () => {
    const storage = makeStorage();
    storage.setItem(draftKey("p1"), "{not json");
    expect(readDraft(storage, "p1")).toBeNull();
  });

  it("结构不符（缺 baseVersion）返回 null", () => {
    const storage = makeStorage();
    storage.setItem(draftKey("p1"), JSON.stringify({ doc, savedAtMs: 1 }));
    expect(readDraft(storage, "p1")).toBeNull();
  });

  it("clearDraft 删除该键", () => {
    const storage = makeStorage();
    writeDraft(storage, "p1", { doc, baseVersion: 1, savedAtMs: 1 });
    clearDraft(storage, "p1");
    expect(readDraft(storage, "p1")).toBeNull();
  });
});
