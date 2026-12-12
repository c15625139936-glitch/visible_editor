import { describe, expect, it } from "vitest";
import { parseDoc, SCHEMA_VERSION } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { HISTORY_LIMIT, createStore } from "./store";

function makeDoc(title: string): Doc {
  return parseDoc({
    version: SCHEMA_VERSION,
    id: "doc-t14",
    title,
    canvas: { width: 1280, height: 720 },
    scenes: [{ id: "s1", name: "S1", duration: 500 }],
  });
}

describe("createStore 基本形态", () => {
  it("返回初始文档且初始不可撤销", () => {
    const store = createStore(makeDoc("t0"));
    expect(store.getDoc().title).toBe("t0");
    expect(store.canUndo()).toBe(false);
    expect(store.canRedo()).toBe(false);
  });

  it("commit 换文档并通知一次", () => {
    const store = createStore(makeDoc("t0"));
    const seen: string[] = [];
    store.subscribe((doc) => seen.push(doc.title));
    store.commit({ doc: makeDoc("t1"), label: "a" });
    expect(store.getDoc().title).toBe("t1");
    expect(seen).toEqual(["t1"]);
  });

  it("提交同一份 doc 引用不记历史", () => {
    const store = createStore(makeDoc("t0"));
    store.commit({ doc: store.getDoc(), label: "noop" });
    expect(store.getDepth()).toEqual({ undo: 0, redo: 0 });
  });

  it("subscribe 取消后不再收到通知", () => {
    const store = createStore(makeDoc("t0"));
    const seen: string[] = [];
    const off = store.subscribe((doc) => seen.push(doc.title));
    store.commit({ doc: makeDoc("t1"), label: "a" });
    off();
    store.commit({ doc: makeDoc("t2"), label: "b" });
    expect(seen).toEqual(["t1"]);
  });
});

describe("撤销与重做", () => {
  it("undo 回退一步并通知", () => {
    const store = createStore(makeDoc("t0"));
    const seen: string[] = [];
    store.subscribe((doc) => seen.push(doc.title));
    store.commit({ doc: makeDoc("t1"), label: "a" });
    const back = store.undo();
    expect(back?.title).toBe("t0");
    expect(seen).toEqual(["t1", "t0"]);
  });

  it("redo 前进回被撤的那一步", () => {
    const store = createStore(makeDoc("t0"));
    store.commit({ doc: makeDoc("t1"), label: "a" });
    store.undo();
    const forward = store.redo();
    expect(forward?.title).toBe("t1");
    expect(store.getDepth()).toEqual({ undo: 1, redo: 0 });
  });

  it("没有历史时 undo/redo 返回 null 且不通知", () => {
    const store = createStore(makeDoc("t0"));
    const seen: string[] = [];
    store.subscribe((doc) => seen.push(doc.title));
    expect(store.undo()).toBeNull();
    expect(store.redo()).toBeNull();
    expect(seen).toEqual([]);
  });

  it("连撤 20 步回到初始态", () => {
    const store = createStore(makeDoc("t0"));
    for (let step = 1; step <= 20; step += 1) {
      store.commit({ doc: makeDoc(`t${String(step)}`), label: `改${String(step)}` });
    }
    expect(store.getDepth().undo).toBe(20);
    for (let step = 0; step < 20; step += 1) {
      store.undo();
    }
    expect(store.getDoc().title).toBe("t0");
    expect(store.canUndo()).toBe(false);
    expect(store.getDepth().redo).toBe(20);
  });

  it("撤销后新提交清空 redo 分支", () => {
    const store = createStore(makeDoc("t0"));
    store.commit({ doc: makeDoc("t1"), label: "a" });
    store.commit({ doc: makeDoc("t2"), label: "b" });
    store.undo();
    store.commit({ doc: makeDoc("t3"), label: "c" });
    expect(store.getDepth()).toEqual({ undo: 2, redo: 0 });
    expect(store.getDoc().title).toBe("t3");
  });

  it("历史超过上限丢最旧，深度停在 HISTORY_LIMIT", () => {
    const store = createStore(makeDoc("t0"));
    for (let step = 1; step <= HISTORY_LIMIT + 5; step += 1) {
      store.commit({ doc: makeDoc(`t${String(step)}`), label: `改${String(step)}` });
    }
    expect(store.getDepth().undo).toBe(HISTORY_LIMIT);
  });
});

describe("replace 与 reset", () => {
  it("replace 换文档但不入历史，并清掉 redo", () => {
    const store = createStore(makeDoc("t0"));
    store.commit({ doc: makeDoc("t1"), label: "a" });
    store.undo();
    expect(store.getDepth().redo).toBe(1);
    store.replace(makeDoc("t9"));
    expect(store.getDoc().title).toBe("t9");
    expect(store.getDepth()).toEqual({ undo: 0, redo: 0 });
  });

  it("reset 换文档并清空两侧历史", () => {
    const store = createStore(makeDoc("t0"));
    store.commit({ doc: makeDoc("t1"), label: "a" });
    store.reset(makeDoc("t7"));
    expect(store.getDoc().title).toBe("t7");
    expect(store.getDepth()).toEqual({ undo: 0, redo: 0 });
  });
});
