import type { Doc } from "@repo/schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DataApi, DocRecord, ProjectId } from "./api";
import type { DataError, DataResult } from "./errors";
import { createAutosave } from "./autosave";
import { readDraft, writeDraft, type StorageLike } from "./draft";

afterEach(() => {
  vi.useRealTimers();
});

// 每次调用产出不同引用，便于测 D10 幂等与"最后一次 doc"断言。
// 必须是**合法文档**：readDraft 自 X14-b 起会过 coerceDoc，假 doc 会被判非法丢弃。
let seq = 0;
function mkDoc(tag: string): Doc {
  seq += 1;
  return {
    version: 1,
    id: `doc_${tag}_${seq}`,
    title: tag,
    canvas: { width: 1280, height: 720, background: "#FFFFFF", fps: 30 },
    scenes: [{ id: "scene-1", name: "场景", duration: 3000, background: "#FFFFFF", elements: [], audio: [], animations: [] }],
  };
}

function rec(version: number, doc: Doc): DocRecord {
  return { projectId: "p1", doc, version, updatedAtMs: 1000 + version };
}
const okRes = <T>(data: T): DataResult<T> => ({ ok: true, data });
const failRes = <T>(error: DataError): DataResult<T> => ({ ok: false, error });

type GetDocFn = (projectId: ProjectId) => Promise<DataResult<DocRecord>>;
type SaveDocFn = (projectId: ProjectId, doc: Doc, expectedVersion: number) => Promise<DataResult<DocRecord>>;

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

function newAutosave(getDoc: GetDocFn, saveDoc: SaveDocFn) {
  const storage = makeStorage();
  const api: Pick<DataApi, "getDoc" | "saveDoc"> = { getDoc, saveDoc };
  // now 走注入的 Date.now：test 文件不受 A4 门禁约束；假定时器会同步推进 mocked Date。
  const auto = createAutosave({ api, storage, now: () => Date.now() });
  return { auto, storage };
}

describe("B2 防抖只发一次", () => {
  it("1s 内 5 次不同改动 → saveDoc 恰好 1 次，且是最后一份", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const getDoc = vi.fn<GetDocFn>().mockResolvedValue(okRes(rec(1, mkDoc("s"))));
    const saveDoc = vi.fn<SaveDocFn>().mockResolvedValue(okRes(rec(2, mkDoc("r"))));
    const { auto } = newAutosave(getDoc, saveDoc);
    await auto.hydrate("p1"); // idle, base=1

    const docs = [mkDoc("a"), mkDoc("b"), mkDoc("c"), mkDoc("d"), mkDoc("e")];
    for (const d of docs) {
      auto.onChange(d);
      await vi.advanceTimersByTimeAsync(200);
    }
    await vi.advanceTimersByTimeAsync(1000); // 收尾，让最后一次 trailing 触发

    expect(saveDoc).toHaveBeenCalledTimes(1);
    expect(saveDoc.mock.calls[0]?.[1]).toBe(docs[4]); // 传入的是最后一份
    expect(saveDoc.mock.calls[0]?.[2]).toBe(1); // expected = 当前 base
  });
});

describe("B3 上限等待", () => {
  it("每 100ms 改一次持续 3s（无空闲间隙）→ saveDoc ≥ 2 次", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const getDoc = vi.fn<GetDocFn>().mockResolvedValue(okRes(rec(1, mkDoc("s"))));
    let v = 1;
    const saveDoc = vi.fn<SaveDocFn>().mockImplementation(async () => okRes(rec((v += 1), mkDoc("r"))));
    const { auto } = newAutosave(getDoc, saveDoc);
    await auto.hydrate("p1");

    for (let i = 0; i < 30; i += 1) {
      auto.onChange(mkDoc(`x${i}`));
      await vi.advanceTimersByTimeAsync(100);
    }
    await vi.advanceTimersByTimeAsync(1000); // 收尾 trailing

    expect(saveDoc.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe("B4 断网：不丢、状态对、基线不推进", () => {
  it("saveDoc 返 NETWORK → offline；先落盘再重试；重试耗尽仍 offline", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const getDoc = vi.fn<GetDocFn>().mockResolvedValue(okRes(rec(1, mkDoc("s"))));
    const saveDoc = vi.fn<SaveDocFn>().mockResolvedValue(failRes({ code: "NETWORK", message: "net down" }));
    const { auto, storage } = newAutosave(getDoc, saveDoc);
    await auto.hydrate("p1");

    const d = mkDoc("off");
    auto.onChange(d);
    await vi.advanceTimersByTimeAsync(600); // 触发首次尝试 → 失败

    // ③ 落盘在重试排程之前：此刻 storage 已有草稿，且 doc 深等于最后传入
    expect(readDraft(storage, "p1")?.doc).toEqual(d);
    expect(auto.status().state).toBe("offline");

    await vi.advanceTimersByTimeAsync(20000); // 重试全部耗尽
    expect(auto.status().state).toBe("offline");
    expect(auto.status().pendingSinceMs).toBeDefined();
    // ① 失败从不推进基线：所有 saveDoc 的 expected 恒为 1
    expect(saveDoc.mock.calls.length).toBeGreaterThanOrEqual(2);
    for (const call of saveDoc.mock.calls) expect(call[2]).toBe(1);
  });
});

describe("B5 重连：续存 + 落盘清理", () => {
  it("恢复后 flush → saved、草稿删除、基线推进为返回 version", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const getDoc = vi.fn<GetDocFn>().mockResolvedValue(okRes(rec(1, mkDoc("s"))));
    let online = false;
    const saveDoc = vi.fn<SaveDocFn>().mockImplementation(async () =>
      online ? okRes(rec(2, mkDoc("r"))) : failRes({ code: "NETWORK", message: "net" }),
    );
    const { auto, storage } = newAutosave(getDoc, saveDoc);
    await auto.hydrate("p1");

    auto.onChange(mkDoc("pending"));
    await vi.advanceTimersByTimeAsync(600); // 失败 → offline + 落盘
    expect(readDraft(storage, "p1")).not.toBeNull();

    online = true;
    await auto.flush();
    expect(auto.status().state).toBe("saved");
    expect(readDraft(storage, "p1")).toBeNull(); // 落盘清理

    // 基线已推进到 2：再改一次，saveDoc 应以 expected=2 发出
    saveDoc.mockClear();
    auto.onChange(mkDoc("next"));
    await vi.advanceTimersByTimeAsync(600);
    expect(saveDoc.mock.calls[0]?.[2]).toBe(2);
  });
});

describe("B6 冲突：停手，不覆盖", () => {
  it("CONFLICT → conflict、暴露 current、之后无任何重试、本地未丢", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const server = rec(2, mkDoc("server"));
    const getDoc = vi.fn<GetDocFn>().mockResolvedValue(okRes(rec(1, mkDoc("s"))));
    const saveDoc = vi.fn<SaveDocFn>().mockResolvedValue(
      failRes({ code: "CONFLICT", message: "conflict", cause: { current: server } }),
    );
    const { auto, storage } = newAutosave(getDoc, saveDoc);
    await auto.hydrate("p1");

    const mine = mkDoc("mine");
    auto.onChange(mine);
    await vi.advanceTimersByTimeAsync(600); // 触发尝试 → CONFLICT

    expect(auto.status().state).toBe("conflict");
    expect(auto.status().conflict?.current.version).toBe(2);

    const callsAfterConflict = saveDoc.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10000); // ② 再推进 10s
    expect(saveDoc.mock.calls.length).toBe(callsAfterConflict); // 无自动重试
    // 10.1：不冲突 ≠ 安全——冲突那一次的 expected 必须仍是旧基线 1（基线未被错误推进）。
    //   否则 saveDoc(…,2) 会真写成功直接覆盖别人，"调用次数不变"看不出来。
    expect(saveDoc.mock.calls.at(-1)?.[2]).toBe(1);
    expect(readDraft(storage, "p1")?.doc).toEqual(mine); // 本地 doc 未被丢弃
  });
});

describe("B7 两个终止动作", () => {
  async function toConflict() {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const server = rec(2, mkDoc("server"));
    const getDoc = vi.fn<GetDocFn>().mockResolvedValue(okRes(rec(1, mkDoc("s"))));
    const saveDoc = vi.fn<SaveDocFn>().mockResolvedValue(
      failRes({ code: "CONFLICT", message: "c", cause: { current: server } }),
    );
    const h = newAutosave(getDoc, saveDoc);
    await h.auto.hydrate("p1");
    h.auto.onChange(mkDoc("mine"));
    await vi.advanceTimersByTimeAsync(600);
    expect(h.auto.status().state).toBe("conflict");
    return { ...h, saveDoc };
  }

  it("acceptServer → 草稿删除、基线=服务器(2)、idle", async () => {
    const { auto, storage, saveDoc } = await toConflict();
    auto.acceptServer();
    expect(readDraft(storage, "p1")).toBeNull();
    expect(auto.status().state).toBe("idle");

    saveDoc.mockClear();
    auto.onChange(mkDoc("after"));
    await vi.advanceTimersByTimeAsync(600);
    expect(saveDoc.mock.calls[0]?.[2]).toBe(2); // 采纳了服务器版本为新基线
  });

  it("discardDraft → 草稿删除、基线不变(1)、idle", async () => {
    const { auto, storage, saveDoc } = await toConflict();
    auto.discardDraft();
    expect(readDraft(storage, "p1")).toBeNull();
    expect(auto.status().state).toBe("idle");

    saveDoc.mockClear();
    auto.onChange(mkDoc("after"));
    await vi.advanceTimersByTimeAsync(600);
    expect(saveDoc.mock.calls[0]?.[2]).toBe(1); // 丢弃本地草稿，基线保持原值
  });
});

describe("B8 hydrate 五分支（§5 逐格）", () => {
  it("行1 无草稿 + getDoc ok → idle, base=server", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const getDoc = vi.fn<GetDocFn>().mockResolvedValue(okRes(rec(5, mkDoc("s"))));
    const saveDoc = vi.fn<SaveDocFn>().mockResolvedValue(okRes(rec(6, mkDoc("r"))));
    const { auto } = newAutosave(getDoc, saveDoc);
    const res = await auto.hydrate("p1");
    expect(res.ok && res.data.state).toBe("idle");

    auto.onChange(mkDoc("n"));
    await vi.advanceTimersByTimeAsync(600);
    expect(saveDoc.mock.calls[0]?.[2]).toBe(5);
  });

  it("行2 草稿基线==服务端 → pending，flush 可续存（有写入）", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const getDoc = vi.fn<GetDocFn>().mockResolvedValue(okRes(rec(5, mkDoc("s"))));
    const saveDoc = vi.fn<SaveDocFn>().mockResolvedValue(okRes(rec(6, mkDoc("r"))));
    const { auto, storage } = newAutosave(getDoc, saveDoc);
    writeDraft(storage, "p1", { doc: mkDoc("draft"), baseVersion: 5, savedAtMs: 900 });
    const res = await auto.hydrate("p1");
    expect(res.ok && res.data.state).toBe("pending");

    await auto.flush();
    expect(saveDoc).toHaveBeenCalledTimes(1); // 续存允许
  });

  it("行3 草稿基线<服务端 → conflict，flush 不产生写入", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const getDoc = vi.fn<GetDocFn>().mockResolvedValue(okRes(rec(2, mkDoc("s"))));
    const saveDoc = vi.fn<SaveDocFn>().mockResolvedValue(okRes(rec(3, mkDoc("r"))));
    const { auto, storage } = newAutosave(getDoc, saveDoc);
    writeDraft(storage, "p1", { doc: mkDoc("draft"), baseVersion: 1, savedAtMs: 900 });
    const res = await auto.hydrate("p1");
    expect(res.ok && res.data.state).toBe("conflict");
    expect(auto.status().conflict?.current.version).toBe(2);

    await auto.flush();
    expect(saveDoc).not.toHaveBeenCalled(); // 落后分歧：不许绕过分歧直接写
  });

  it("行4 草稿基线>服务端 → 按 conflict 处理且带 pendingSinceMs", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const getDoc = vi.fn<GetDocFn>().mockResolvedValue(okRes(rec(2, mkDoc("s"))));
    const saveDoc = vi.fn<SaveDocFn>();
    const { auto, storage } = newAutosave(getDoc, saveDoc);
    writeDraft(storage, "p1", { doc: mkDoc("draft"), baseVersion: 7, savedAtMs: 900 });
    const res = await auto.hydrate("p1");
    expect(res.ok && res.data.state).toBe("conflict");
    expect(auto.status().conflict?.current.version).toBe(2);
    expect(auto.status().pendingSinceMs).toBeDefined();
  });

  it("行5 getDoc NOT_FOUND + 草稿 → base=0、pending", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const getDoc = vi.fn<GetDocFn>().mockResolvedValue(failRes({ code: "NOT_FOUND", message: "nf" }));
    const saveDoc = vi.fn<SaveDocFn>().mockResolvedValue(okRes(rec(1, mkDoc("r"))));
    const { auto, storage } = newAutosave(getDoc, saveDoc);
    writeDraft(storage, "p1", { doc: mkDoc("draft"), baseVersion: 3, savedAtMs: 900 });
    const res = await auto.hydrate("p1");
    expect(res.ok && res.data.state).toBe("pending");

    await auto.flush();
    expect(saveDoc.mock.calls[0]?.[2]).toBe(0); // 首次创建基线 0
  });

  it("hydrate getDoc 其它错误（NETWORK）→ 原样返 fail，不臆测状态", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const getDoc = vi.fn<GetDocFn>().mockResolvedValue(failRes({ code: "NETWORK", message: "net" }));
    const saveDoc = vi.fn<SaveDocFn>();
    const { auto } = newAutosave(getDoc, saveDoc);
    const res = await auto.hydrate("p1");
    expect(res.ok).toBe(false);
  });
});

describe("D10 幂等 + 订阅", () => {
  it("同一 doc 引用重复 onChange 只算一次", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const getDoc = vi.fn<GetDocFn>().mockResolvedValue(okRes(rec(1, mkDoc("s"))));
    const saveDoc = vi.fn<SaveDocFn>().mockResolvedValue(okRes(rec(2, mkDoc("r"))));
    const { auto } = newAutosave(getDoc, saveDoc);
    await auto.hydrate("p1");

    const d = mkDoc("same");
    auto.onChange(d);
    auto.onChange(d); // 同一引用 → 忽略
    auto.onChange(d);
    await vi.advanceTimersByTimeAsync(600);
    expect(saveDoc).toHaveBeenCalledTimes(1);
  });

  it("subscribe 收到 pending → saved 的状态流转", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const getDoc = vi.fn<GetDocFn>().mockResolvedValue(okRes(rec(1, mkDoc("s"))));
    const saveDoc = vi.fn<SaveDocFn>().mockResolvedValue(okRes(rec(2, mkDoc("r"))));
    const { auto } = newAutosave(getDoc, saveDoc);
    await auto.hydrate("p1");

    const seen: string[] = [];
    const unsub = auto.subscribe((s) => {
      seen.push(s.state);
    });
    auto.onChange(mkDoc("q"));
    await vi.advanceTimersByTimeAsync(600);
    expect(seen).toContain("pending");
    expect(seen).toContain("saved");
    unsub();
  });
});

describe("B10 落盘失败（配额/隐私模式）与网络失败同样降级", () => {
  it("setItem 抛 QuotaExceededError → onChange 不抛、state offline、flush 仍试网络", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const getDoc = vi.fn<GetDocFn>().mockResolvedValue(okRes(rec(1, mkDoc("s"))));
    const saveDoc = vi.fn<SaveDocFn>().mockResolvedValue(failRes({ code: "NETWORK", message: "net" }));
    // 一个写就抛的存储（模拟 5MB 超限 / 隐私模式 SecurityError）。
    const throwingStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => undefined,
    };
    const auto = createAutosave({ api: { getDoc, saveDoc }, storage: throwingStorage, now: () => Date.now() });
    await auto.hydrate("p1"); // idle, base=1

    // 引擎不抛异常：写存储报错也不能外泄到调用方（会炸在 React 事件处理器里）。
    expect(() => auto.onChange(mkDoc("big"))).not.toThrow();
    await vi.advanceTimersByTimeAsync(600); // 触发尝试：NETWORK + 落盘报错均被吞

    expect(auto.status().state).toBe("offline");
    expect(auto.status().pendingSinceMs).toBeDefined(); // 改动仍在内存，未清

    // 内存改动没丢：flush 仍会拿同一份 doc 去试网络。
    saveDoc.mockClear();
    await auto.flush();
    expect(saveDoc).toHaveBeenCalledTimes(1);
    expect(saveDoc.mock.calls[0]?.[2]).toBe(1);
  });
});

describe("B11 adopt：外部写入后对齐基线（T41-b）", () => {
  it("adopt 后 version() 推进，随后的改动以新基线发保存", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const expecteds: number[] = [];
    const { auto } = newAutosave(
      async () => okRes(rec(2, mkDoc("srv"))),
      async (_pid, doc, expected) => {
        expecteds.push(expected);
        return okRes(rec(expected + 1, doc));
      },
    );
    await auto.hydrate("p1");
    expect(auto.version()).toBe(2);

    // 回滚成功：库里刚被写成 v7，界面也换成了那份旧内容。
    auto.adopt(rec(7, mkDoc("restored")));
    expect(auto.version()).toBe(7);
    expect(auto.status().state).toBe("saved");

    auto.onChange(mkDoc("edited"));
    await vi.advanceTimersByTimeAsync(600);
    expect(expecteds).toEqual([7]); // 用 adopt 的基线，不是 hydrate 的 2
  });

  it("adopt 之前排队中的保存被清掉：不会把回滚前的本地内容再推上去", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const expecteds: number[] = [];
    const { auto } = newAutosave(
      async () => okRes(rec(2, mkDoc("srv"))),
      async (_pid, doc, expected) => {
        expecteds.push(expected);
        return okRes(rec(expected + 1, doc));
      },
    );
    await auto.hydrate("p1");
    auto.onChange(mkDoc("local")); // 进入 pending，防抖定时器已排
    auto.adopt(rec(4, mkDoc("restored")));
    await vi.advanceTimersByTimeAsync(5000);
    expect(expecteds).toEqual([]); // 一次都没发
    expect(auto.version()).toBe(4);
  });

  it("adopt 解除冲突态并清掉本地草稿", async () => {
    const { auto, storage } = newAutosave(
      async () => okRes(rec(3, mkDoc("srv"))),
      async () => {
        throw new Error("冲突态不该发保存");
      },
    );
    writeDraft(storage, "p1", { doc: mkDoc("draft"), baseVersion: 1, savedAtMs: 900 });
    const hydrated = await auto.hydrate("p1");
    expect(hydrated.ok).toBe(true);
    expect(auto.status().state).toBe("conflict");

    auto.adopt(rec(9, mkDoc("restored")));
    expect(auto.status().state).toBe("saved");
    expect(auto.status().conflict).toBeUndefined();
    expect(auto.version()).toBe(9);
    expect(readDraft(storage, "p1")).toBeNull();
  });
});
