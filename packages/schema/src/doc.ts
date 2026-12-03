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
    });
  });

export type Doc = z.infer<typeof DocSchema>;
export type Canvas = z.infer<typeof Canvas>;
