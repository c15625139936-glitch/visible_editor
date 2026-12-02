/** 模型版本与硬性上限。上限集中定义，避免各处魔数不一致。 */
export const SCHEMA_VERSION = 1 as const;

export const LIMITS = {
  scenes: 500,
  elementsPerScene: 500,
  animationsPerScene: 500,
  audioPerScene: 16,
  minSceneMs: 100,
  maxSceneMs: 3_600_000,
  canvasMin: 240,
  canvasMax: 7680,
  fpsMin: 12,
  fpsMax: 60,
} as const;
