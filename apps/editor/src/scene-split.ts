/**
 * 场景按播放头切割（`SCN-03`）：`scene.split` 的界面入口。
 *
 * `scene.split` 从 T26 起就有命令，切点、逆命令（三条命令组成的序列）、跨界对象
 * 全部在 `applySceneSplit` 里实现得清清楚楚——但界面从没有过一个按钮，
 * 于是"把一幕从播放头处切成两段"这件事在编辑器里做不到（`AUD-01` 审计里
 * 它是"有命令无手势"的典型）。这一层补的就是这一步。
 *
 * 三件事必须在这里做，而不是丢给命令层：
 * 1. **全局播放头 → 场景内局部时间**：`playheadMs` 是整条时间轴上的位置，
 *    `scene.split` 要的是 `atLocalMs`。换算用 `sceneStartOf`（`@repo/editor-ui` 已导出），
 *    不自己累加一遍 `duration`——累加口径一旦和 L1 场景轨不一致，切点就会错位。
 * 2. **播放头不在本场景内**：播放头停在别的场景上时，按"切割当前场景"来算会得到
 *    负数或超长的时间。这类情况给出"播放头不在本场景内"，而不是夹到边界上
 *    ——夹边界等于用户没说清就把东西切在开头，切完得靠 Ctrl+Z 猜。
 * 3. **两段都 ≥ `LIMITS.minSceneMs`**：命令层也会校验，但那时报的是"切点 50ms、
 *    原时长 5000ms"这种数字句；界面先挡一次，可以说"再往后拖一点"。
 *
 * 明确**不在这里**做的一件事：跨切点的元素 / 音频（`applySceneSplit` 的 `blockers`）。
 * 那需要逐元素读 `timing` 与 `cue.loop`，命令层已经算得比这里细，理由也更具体
 * （它会点名是哪个元素、哪条音频、是不是 loop）。这里先挡一遍只会让同一条错有两个说法。
 */
import { LIMITS } from "@repo/schema";
import type { Doc } from "@repo/schema";
import { sceneStartOf } from "@repo/editor-ui";

export type SplitPlan =
  | {
      readonly ok: true;
      readonly command: {
        readonly kind: "scene.split";
        readonly sceneId: string;
        readonly newSceneId: string;
        readonly atLocalMs: number;
      };
    }
  | { readonly ok: false; readonly reason: string };

export function planSceneSplit(input: {
  readonly doc: Doc;
  readonly sceneId: string;
  readonly newSceneId: string;
  /** 整条时间轴上的播放头位置（毫秒） */
  readonly playheadMs: number;
}): SplitPlan {
  const scene = input.doc.scenes.find((item) => item.id === input.sceneId);
  if (scene === undefined) return { ok: false, reason: "找不到要切割的场景" };
  if (input.newSceneId === input.sceneId) return { ok: false, reason: "新场景 id 不能与被切割的场景相同" };
  if (input.doc.scenes.some((item) => item.id === input.newSceneId)) {
    return { ok: false, reason: `场景 id 已存在：${input.newSceneId}` };
  }

  const startMs = sceneStartOf(input.doc, input.sceneId);
  if (startMs === null) return { ok: false, reason: "找不到要切割的场景" };
  const local = Math.round(input.playheadMs - startMs);
  if (local <= 0 || local >= scene.duration) {
    return {
      ok: false,
      reason: `播放头不在本场景内（本场景 ${String(startMs)}–${String(startMs + scene.duration)}ms，播放头 ${String(input.playheadMs)}ms）`,
    };
  }
  if (local < LIMITS.minSceneMs) {
    return {
      ok: false,
      reason: `切点距场景开头只有 ${String(local)}ms，两段都须 ≥ ${String(LIMITS.minSceneMs)}ms，再往后拖一点`,
    };
  }
  const rest = scene.duration - local;
  if (rest < LIMITS.minSceneMs) {
    return {
      ok: false,
      reason: `切点距场景结尾只剩 ${String(rest)}ms，两段都须 ≥ ${String(LIMITS.minSceneMs)}ms，再往前拖一点`,
    };
  }

  return {
    ok: true,
    command: {
      kind: "scene.split",
      sceneId: input.sceneId,
      newSceneId: input.newSceneId,
      atLocalMs: local,
    },
  };
}
