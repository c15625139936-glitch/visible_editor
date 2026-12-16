/**
 * 标准样本与压测生成器（T13）。
 *
 * 三档 fixture 各管一件事：
 * - `minimalDoc` 最小合法文档，下游 smoke 用（1 场景 1 文字）；
 * - `richDoc` 覆盖 `Element` 联合的每个分支（文字/形状/图片/视频）+ 音频 + 动画轨；
 * - `boundaryDoc` / `boundaryMaxDoc` 贴 `LIMITS` 的下界与上界，钉住"边界以内必须接受"。
 *
 * `stressDoc` 产出合法大文档（压测解析与渲染用），`overLimitDoc` 故意越界且**不校验**，
 * 交给调用方用 `safeParseDoc` 断言拒绝行为——两件事分开，避免"生成器顺手改数"。
 *
 * 所有返回 `Doc` 的函数都过一遍 `parseDoc`：样本自己不合 schema 就在调用处炸，
 * 不会把一份"看着对"的对象喂给下游。
 */
import { LIMITS, SCHEMA_VERSION } from "./constants";
import type { Doc } from "./doc";
import { parseDoc } from "./parse";

const IMAGE_SRC = "https://example.test/asset/a.png";
const VIDEO_SRC = "https://example.test/asset/v.mp4";
const AUDIO_SRC = "https://example.test/asset/bgm.mp3";

/** 文字元素：只给必填项，其余靠 schema 默认值填充（顺便验证默认值真的生效） */
function textElement(id: string, startMs: number, durationMs: number, content: string) {
  return {
    id,
    type: "text" as const,
    transform: { x: 0.1, y: 0.1, width: 0.6, height: 0.2 },
    timing: { start: startMs, duration: durationMs },
    text: content,
    style: { fontSize: 32 },
  };
}

function shapeElement(id: string, startMs: number, durationMs: number) {
  return {
    id,
    type: "shape" as const,
    transform: { x: 0.6, y: 0.6, width: 0.2, height: 0.2 },
    timing: { start: startMs, duration: durationMs },
    shape: "rect" as const,
    fill: "#3B82F6",
  };
}

function imageElement(id: string, startMs: number, durationMs: number) {
  return {
    id,
    type: "image" as const,
    transform: { x: 0.05, y: 0.5, width: 0.3, height: 0.3 },
    timing: { start: startMs, duration: durationMs },
    src: IMAGE_SRC,
  };
}

function videoElement(id: string, startMs: number, durationMs: number) {
  return {
    id,
    type: "video" as const,
    transform: { x: 0.3, y: 0.3, width: 0.5, height: 0.5 },
    timing: { start: startMs, duration: durationMs },
    src: VIDEO_SRC,
  };
}

/** 最小合法文档：1 场景、1 文字、场景取其时长下界 */
export function minimalDoc(): Doc {
  return parseDoc({
    version: SCHEMA_VERSION,
    id: "doc-minimal",
    title: "最小样本",
    canvas: { width: 1280, height: 720 },
    scenes: [
      {
        id: "s1",
        name: "封面",
        duration: LIMITS.minSceneMs,
        elements: [textElement("e1", 0, LIMITS.minSceneMs, "最小样本")],
      },
    ],
  });
}

/** 满配文档：2 场景，四类元素齐全，带音频条与一条动画轨 */
export function richDoc(): Doc {
  return parseDoc({
    version: SCHEMA_VERSION,
    id: "doc-rich",
    title: "满配样本",
    canvas: { width: 1920, height: 1080, fps: 30 },
    scenes: [
      {
        id: "s1",
        name: "标题",
        duration: 2000,
        elements: [
          textElement("e-text", 0, 2000, "满配样本"),
          shapeElement("e-shape", 200, 1800),
          imageElement("e-image", 0, 1000),
        ],
        audio: [{ id: "a1", src: AUDIO_SRC, start: 0, duration: 2000 }],
        animations: [
          {
            targetId: "e-text",
            property: "opacity" as const,
            keyframes: [
              { t: 0, value: 1 },
              { t: 900, value: 0 },
            ],
          },
        ],
      },
      {
        id: "s2",
        name: "视频",
        duration: 3000,
        elements: [videoElement("e-video", 0, 3000)],
      },
    ],
  });
}

/** 下界样本：画布/帧率/场景时长/元素尺寸都取 LIMITS 允许的最小值 */
export function boundaryDoc(): Doc {
  return parseDoc({
    version: SCHEMA_VERSION,
    id: "doc-boundary-min",
    title: "下界样本",
    canvas: { width: LIMITS.canvasMin, height: LIMITS.canvasMin, fps: LIMITS.fpsMin },
    scenes: [
      {
        id: "s1",
        name: "下界",
        duration: LIMITS.minSceneMs,
        elements: [
          {
            id: "e1",
            type: "text" as const,
            // width/height 下界 0.001；x/y 贴 0
            transform: { x: 0, y: 0, width: 0.001, height: 0.001 },
            timing: { start: 0, duration: LIMITS.minSceneMs },
            text: "b",
            style: { fontSize: 8 },
          },
          {
            id: "e2",
            type: "shape" as const,
            transform: { x: 0, y: 0, width: 1, height: 1 },
            timing: { start: 0, duration: LIMITS.minSceneMs },
            shape: "ellipse" as const,
            fill: "#FFF",
          },
        ],
      },
    ],
  });
}

/** 上界样本：画布/帧率/场景时长都取 LIMITS 允许的最大值，元素铺满整场 */
export function boundaryMaxDoc(): Doc {
  return parseDoc({
    version: SCHEMA_VERSION,
    id: "doc-boundary-max",
    title: "上界样本",
    canvas: { width: LIMITS.canvasMax, height: LIMITS.canvasMax, fps: LIMITS.fpsMax },
    scenes: [
      {
        id: "s1",
        name: "上界",
        duration: LIMITS.maxSceneMs,
        elements: [
          {
            id: "e1",
            type: "shape" as const,
            transform: { x: 0, y: 0, width: 1, height: 1 },
            timing: { start: 0, duration: LIMITS.maxSceneMs },
            shape: "rect" as const,
            fill: "#000000FF",
          },
        ],
      },
    ],
  });
}

export interface StressOptions {
  readonly scenes: number;
  readonly elementsPerScene: number;
}

/** 每个场景的固定时长：压测关心的是规模，不是时间分布 */
const STRESS_SCENE_MS = 1000;

function rawStress(options: StressOptions): unknown {
  const { scenes, elementsPerScene } = options;
  return {
    version: SCHEMA_VERSION,
    id: "doc-stress",
    title: "压测样本",
    canvas: { width: 1920, height: 1080, fps: 30 },
    scenes: Array.from({ length: scenes }, (_unused, sceneIndex) => ({
      id: `s${String(sceneIndex)}`,
      name: `场景 ${String(sceneIndex + 1)}`,
      duration: STRESS_SCENE_MS,
      elements: Array.from({ length: elementsPerScene }, (_u, elementIndex) =>
        textElement(`e-${String(sceneIndex)}-${String(elementIndex)}`, 0, STRESS_SCENE_MS, "x"),
      ),
    })),
  };
}

/**
 * 合法大文档。规模一旦越过 `LIMITS` 就抛 `TypeError`（而不是交给 zod 报一堆 issue：
 * 调用方要的是"我要 5000 个元素"，越界应当立刻可见）。
 */
export function stressDoc(options: StressOptions): Doc {
  const { scenes, elementsPerScene } = options;
  if (!Number.isInteger(scenes) || scenes < 1 || scenes > LIMITS.scenes) {
    throw new TypeError(`scenes 需为 1..${String(LIMITS.scenes)} 的整数，收到 ${String(scenes)}`);
  }
  if (
    !Number.isInteger(elementsPerScene) ||
    elementsPerScene < 0 ||
    elementsPerScene > LIMITS.elementsPerScene
  ) {
    throw new TypeError(
      `elementsPerScene 需为 0..${String(LIMITS.elementsPerScene)} 的整数，收到 ${String(elementsPerScene)}`,
    );
  }
  return parseDoc(rawStress(options));
}

/** 故意越界的原始对象（不校验），供 `safeParseDoc` 断言拒绝路径与 issue 位置 */
export function overLimitDoc(options: StressOptions): unknown {
  return rawStress(options);
}
