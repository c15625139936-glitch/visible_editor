/**
 * @repo/renderer 对外入口（具名导出，内部工具不外漏）。
 *
 * 依赖边界（见 docs/技术方案/01 第 6 节、02 第 4 节 C3/C4）：
 * 允许 @repo/schema、@repo/element-spec、react（peer）；
 * 禁止 engine 的 Clock / resolveScene、editor-core / editor-ui / ui / data / apps / 直接 fetch。
 *
 * 注意：import 本入口即完成四个元素渲染器的注册（renderers/index 在导出链上）。
 * setPaintFrameForTests 是 renderToCanvas 的测试入口，故意不从这里导出。
 */
export { toPixelRect } from "./geometry";
export type { PixelRect } from "./geometry";
export { SceneRenderer } from "./SceneRenderer";
export type {
  ElementSlotArgs,
  RenderedElement,
  RenderSnapshot,
  SceneRendererProps,
} from "./SceneRenderer";
export {
  getElementRenderer,
  imageRenderer,
  listElementRenderers,
  registerElementRenderer,
  shapeRenderer,
  textRenderer,
  videoRenderer,
} from "./renderers";
export type { ElementRendererFn, RegisteredElementRenderer } from "./renderers";
export {
  EXPORT_BACKPRESSURE_POLL_MS,
  EXPORT_BACKPRESSURE_QUEUE_LIMIT,
  EXPORT_BENCH_QUEUE_LIMIT,
  EXPORT_BITRATE,
  EXPORT_FPS,
  frameBudgetMs,
} from "./export/export-budget";
export { planFrames, totalDuration } from "./frames";
export type { FramePlanOptions } from "./frames";
export { renderToCanvas } from "./renderToCanvas";
export { renderFrameAt } from "./renderToCanvas";
export { createDomVideo, createVideoAdapterHost, isPooledVideoSurface } from "./video-adapter";
export type {
  PlannedVideoLayer,
  PooledVideoSurface,
  VideoAdapterCounters,
  VideoAdapterHost,
  VideoAdapterHostOptions,
  VideoCreateContext,
  VideoFramePlan,
  VideoLayerInput,
  VideoLikeAdapter,
  VideoPlanOptionsLike,
  VideoPoolCountersLike,
  VideoPoolDepsLike,
  VideoPoolLimitsLike,
  VideoPoolLike,
} from "./video-adapter";
export type {
  FrameSink,
  FrameTarget,
  OffscreenVideoCounters,
  OffscreenVideoOptions,
  PaintFrame,
  PaintInput,
  PaintVideoInput,
  RenderFrameAtOptions,
  RenderToCanvasOptions,
  ResolveFrame,
} from "./renderToCanvas";
// T32 阶段 B：导出与层清单换算都必须从入口拿得到（§15.1 / §15.6）。只按源码路径
// 可用等于没有——消费方（播放页、app）找不到就会在自家再写一遍，正是要防的东西。
export { exportVideo, ExportCancelledError, EXPORT_MIME_TYPE, EXPORT_MP4_MIME_TYPE } from "./export/exporter";
export type {
  ExportAudioOptions,
  ExportAudioStatus,
  ExportCounters,
  ExportResult,
  ExportVideoOptions,
} from "./export/exporter";
// T60 = P-05：容器决策必须能从入口拿到，否则播放页会自己再写一套"能不能出 MP4"的判断
export { chooseContainer, probeExportFormat, H264_CODEC_CANDIDATES, AAC_CODEC } from "./export/formats";
export type { ExportContainer, ExportFormatRequest, ExportFormatSupport } from "./export/formats";
export { createMp4Muxer } from "./export/mp4";
export {
  AudioTrackUnavailableError,
  encodeTimeline,
  mixTimeline,
  renderAudioTrack,
} from "./export/audio-track";
export type {
  AudioDataFactory,
  AudioEncoderFactory,
  ExportAudioClip,
  RenderedAudioTrack,
} from "./export/audio-track";
export type { ExportProgress } from "./export/scheduler";
export { makeLayersFor } from "./offscreen/layers";
export { TransitionStage, transitionLayerStyles } from "./TransitionStage";
export type { TransitionInput, TransitionLayerStyles } from "./TransitionStage";
export { createAudioAdapter } from "./audio-adapter";
export type {
  AudioAdapter,
  AudioAdapterCounters,
  AudioAdapterOptions,
} from "./audio-adapter";

export type { LayersFor, LayersForOptions } from "./offscreen/layers";
