/**
 * `frame-harness.html` 暴露的窗口契约（T17 补写；harness 入口与用例由 T39 启用）。
 *
 * `tsconfig.base.json` 开了 `moduleDetection: "force"`，所以本文件必须走
 * `declare global` —— 直接写 `interface Window` 会被当成模块内的局部声明。
 *
 * `run` 在类型上不带 `null`：html 的 shim 初始给过 `null`，但用例只在
 * `status === "ready"` 之后调用；类型带 `null` 会让 spec 每次调用都补一层判空。
 */
declare global {
  interface FrameHarnessRunOptions {
    width: number;
    height: number;
    dpr: number;
    fps: number;
    signal?: AbortSignal;
    onEachFrame?: (t: number) => void;
  }

  interface FrameHarnessResult {
    frameCount: number;
    marks: string[];
    errors: string[];
  }

  interface FrameHarnessApi {
    status: "awaiting-bundle" | "ready";
    run: (options: FrameHarnessRunOptions) => Promise<FrameHarnessResult>;
    liveObjectUrls: number;
  }

  interface Window {
    __frameHarness: FrameHarnessApi;
    __installHarness: (api: { run: FrameHarnessApi["run"] }) => void;
  }
}

export {};
