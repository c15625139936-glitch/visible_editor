/**
 * Frame：全局时间在三层时间轴上定位后的结果（01 第 3 节"三层时间换算"）。
 *
 * L1 场景轨（Doc.scenes 顺序拼接）→ 场景；L2 场景内轨（element.timing）→ 元素；
 * L3 全局轨（audio cues 等）不参与画面求值，T02 不涉及。
 *
 * 定位由 resolve.ts 的 locateFrame(doc, t) 完成，调用方拿到的 localT
 * 可直接喂给 resolveScene——不需要自己减场景起点。
 */
export interface Frame {
  /** 全局毫秒，从作品起点算，整数（输入已夹取） */
  t: number;
  /** 命中的场景下标（对应 Doc.scenes 顺序） */
  sceneIndex: number;
  /** 相对命中场景起点的毫秒，范围 [0, scene.duration) */
  localT: number;
  /** 命中场景内进度，范围 [0, 1) */
  progress: number;
}
