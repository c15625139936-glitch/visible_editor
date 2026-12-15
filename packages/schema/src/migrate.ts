/**
 * 版本迁移：读入未知 JSON → 识别版本 → 补齐到当前版本。
 * 迁移本身就是"对旧数据做 parse"，仍然复用 zod，不写第二套校验逻辑。
 */
import { z } from "zod";
import { SCHEMA_VERSION } from "./constants";
import { DocSchema, type Doc } from "./doc";
import { coerceDoc } from "./coerce";

const VersionProbe = z.object({ version: z.number().int().min(0) });

export class UnsupportedVersionError extends Error {
  constructor(readonly version: number) {
    super(`不支持的文档版本 ${version}，当前版本为 ${SCHEMA_VERSION}`);
    this.name = "UnsupportedVersionError";
  }
}

/**
 * 当前只有 v1；新增版本时在此处按 version 逐级升级，再统一交给 `coerceDoc`。
 *
 * 口径与 `coerceDoc` 对齐（X14）：`version` 缺失按当前版本处理，并顺手修同版本内的
 * 形态偏差（`null` 字段、未知键）。这样「升级」与「修补」只有一条实现，不会出现
 * 「迁移说能读、coerce 说不能读」的两套判断。
 */
export function migrateToCurrent(input: unknown): Doc {
  return coerceDoc(input).doc;
}
