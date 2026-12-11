/**
 * 调度器用例（T32 §7 B4 / B10）。
 *
 * 纯状态机，不需要任何宿主替身：时钟、进度回传、取消信号全部注入，
 * 所以每条断言都是确定的——同一串调用必然得到同一串读数。
 */
import { describe, expect, it } from "vitest";
import { createExportScheduler, type ExportProgress, type SchedulerDeps } from "./scheduler";

interface Harness {
  readonly scheduler: ReturnType<typeof createExportScheduler>;
  readonly emitted: ExportProgress[];
  /** 推进注入时钟 */
  readonly tick: (ms: number) => void;
  /** 让 shouldCancel 从下一次调用起返回 true */
  readonly requestCancel: () => void;
}

function harness(): Harness {
  const emitted: ExportProgress[] = [];
  let now = 1_000;
  let cancel = false;
  const deps: SchedulerDeps = {
    now: () => now,
    onProgress: (progress) => {
      emitted.push(progress);
    },
    shouldCancel: () => cancel,
  };
  return {
    scheduler: createExportScheduler(deps),
    emitted,
    tick: (ms) => {
      now += ms;
    },
    requestCancel: () => {
      cancel = true;
    },
  };
}

describe("createExportScheduler", () => {
  it("未 begin 时是 idle，计数全 0，elapsedMs 不读时钟", () => {
    const { scheduler, tick } = harness();
    tick(5_000);
    expect(scheduler.progress()).toEqual({
      phase: "idle",
      framesTotal: 0,
      framesEncoded: 0,
      framesDropped: 0,
      elapsedMs: 0,
      reason: null,
    });
  });

  it("begin 后进入 rendering，framesTotal 来自调用方（调度器不自己算帧序）", () => {
    const { scheduler } = harness();
    scheduler.begin(91);
    expect(scheduler.progress().phase).toBe("rendering");
    expect(scheduler.progress().framesTotal).toBe(91);
  });

  it("begin 只生效一次：重复调用不会把计数清零", () => {
    const { scheduler } = harness();
    scheduler.begin(3);
    scheduler.frameEncoded();
    scheduler.begin(99);
    expect(scheduler.progress().framesTotal).toBe(3);
    expect(scheduler.progress().framesEncoded).toBe(1);
  });

  it("进度是真进度：framesEncoded 只在 frameEncoded 时加一，phase 随之转 encoding", () => {
    const { scheduler } = harness();
    scheduler.begin(3);
    expect(scheduler.progress().phase).toBe("rendering");
    scheduler.frameEncoded();
    scheduler.frameEncoded();
    expect(scheduler.progress().framesEncoded).toBe(2);
    expect(scheduler.progress().phase).toBe("encoding");
  });

  it("elapsedMs 来自注入的 now()，不读内部时钟", () => {
    const { scheduler, tick } = harness();
    scheduler.begin(1);
    tick(250);
    expect(scheduler.progress().elapsedMs).toBe(250);
    tick(750);
    expect(scheduler.progress().elapsedMs).toBe(1_000);
  });

  it("每次状态变化都回传进度，最后一条与 progress() 一致", () => {
    const { scheduler, emitted } = harness();
    scheduler.begin(2);
    scheduler.frameEncoded();
    scheduler.frameEncoded();
    scheduler.beginFlush();
    scheduler.finish();
    expect(emitted.map((progress) => progress.phase)).toEqual([
      "rendering",
      "encoding",
      "encoding",
      "flush",
      "done",
    ]);
    expect(emitted[emitted.length - 1]).toEqual(scheduler.progress());
  });

  it("帧数对不上 → failed，不转 done（B4：少一帧就是静默丢帧）", () => {
    const { scheduler } = harness();
    scheduler.begin(3);
    scheduler.frameEncoded();
    scheduler.frameEncoded();
    scheduler.finish();
    expect(scheduler.progress().phase).toBe("failed");
    expect(scheduler.progress().reason).toContain("帧数对不上");
  });

  it("丢过帧 → failed，不转 done（B4：拒收的帧不许被当成成功）", () => {
    const { scheduler } = harness();
    scheduler.begin(3);
    scheduler.frameEncoded();
    scheduler.frameDropped();
    scheduler.frameEncoded();
    scheduler.finish();
    expect(scheduler.progress().framesDropped).toBe(1);
    expect(scheduler.progress().phase).toBe("failed");
    expect(scheduler.progress().reason).toContain("拒收");
  });

  it("帧数齐且零丢帧 → done", () => {
    const { scheduler } = harness();
    scheduler.begin(2);
    scheduler.frameEncoded();
    scheduler.frameEncoded();
    scheduler.finish();
    expect(scheduler.progress().phase).toBe("done");
    expect(scheduler.progress().reason).toBeNull();
  });

  it("poll 命中取消 → cancelled，且此后计数不再前进（B10）", () => {
    const { scheduler, requestCancel } = harness();
    scheduler.begin(5);
    scheduler.frameEncoded();
    expect(scheduler.poll()).toBe(false);

    requestCancel();
    expect(scheduler.poll()).toBe(true);
    expect(scheduler.progress().phase).toBe("cancelled");

    scheduler.frameEncoded();
    scheduler.frameDropped();
    expect(scheduler.progress().framesEncoded).toBe(1);
    expect(scheduler.progress().framesDropped).toBe(0);
    // 终态之后 poll 恒为 true：调用方不会再往编码器送帧
    expect(scheduler.poll()).toBe(true);
  });

  it("终态先到的赢：取消之后再 fail 不改结论", () => {
    const { scheduler, requestCancel } = harness();
    scheduler.begin(2);
    requestCancel();
    scheduler.poll();
    scheduler.fail("收尾时报错");
    expect(scheduler.progress().phase).toBe("cancelled");
    expect(scheduler.progress().reason).toBeNull();
  });

  it("failed 之后 finish / cancel 都不改结论", () => {
    const { scheduler } = harness();
    scheduler.begin(1);
    scheduler.fail("编码器炸了");
    scheduler.finish();
    scheduler.cancel();
    expect(scheduler.progress().phase).toBe("failed");
    expect(scheduler.progress().reason).toBe("编码器炸了");
  });

  it("未取消时 poll 不改状态", () => {
    const { scheduler } = harness();
    scheduler.begin(1);
    expect(scheduler.poll()).toBe(false);
    expect(scheduler.progress().phase).toBe("rendering");
  });
});
