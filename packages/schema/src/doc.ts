/**
 * 文档根模型。一份文档同时驱动编辑、播放与导出，
 * 因此这里不区分"编辑态"与"播放态"字段——快照即真相。
 */
import { z } from "zod";
import { HexColor, Id } from "./common";
import { LIMITS, SCHEMA_VERSION } from "./constants";
import { Scene } from "./scene";

export const Canvas = z.strictObject({
  width: z.number().int().min(LIMITS.canvasMin).max(LIMITS.canvasMax),
  height: z.number().int().min(LIMITS.canvasMin).max(LIMITS.canvasMax),
  background: HexColor.default("#FFFFFF"),
  fps: z.number().int().min(LIMITS.fpsMin).max(LIMITS.fpsMax).default(30),
});

export const DocSchema = z
  .strictObject({
    version: z.literal(SCHEMA_VERSION),
    id: Id,
    title: z.string().min(1).max(200),
    canvas: Canvas,
    scenes: z.array(Scene).min(1).max(LIMITS.scenes),
    createdAtMs: z.number().int().optional(),
    updatedAtMs: z.number().int().optional(),
  })
  .superRefine((doc, ctx) => {
    const sceneIds = new Set<string>();
    doc.scenes.forEach((scene, index) => {
      if (sceneIds.has(scene.id)) {
        ctx.addIssue({
          code: "custom",
          message: `场景 id 在文档内重复：${scene.id}`,
          path: ["scenes", index, "id"],
        });
      }
      sceneIds.add(scene.id);

      // 视频的素材内区间（E-04）：跨字段校验只能放在这里，元素自身的 strictObject
      // 一挂 superRefine 就不再是纯对象，discriminatedUnion 直接编不过。
      // `mediaOut <= mediaIn` 不是"奇怪但可用"，而是**恒不可画**的一层：
      // 池会把它判成越界返回 null，作者看到的是"视频不见了"却没有任何提示。
      // 所以这条在文档层就拒掉，而不是留到渲染期静默。
      scene.elements.forEach((element, elementIndex) => {
        if (element.type !== "video") return;
        const { mediaIn, mediaOut } = element;
        if (mediaIn === undefined || mediaOut === undefined) return;
        if (mediaOut > mediaIn) return;
        ctx.addIssue({
          code: "custom",
          message: `视频 ${element.id} 的素材终点必须大于素材起点（mediaOut ${mediaOut} ≤ mediaIn ${mediaIn}）`,
          path: ["scenes", index, "elements", elementIndex, "mediaOut"],
        });
      });
    });
  });

export type Doc = z.infer<typeof DocSchema>;
export type Canvas = z.infer<typeof Canvas>;
