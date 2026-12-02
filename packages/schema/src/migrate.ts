/**
 * 版本迁移：读入未知 JSON → 识别版本 → 补齐到当前版本。
 * 迁移本身就是"对旧数据做 parse"，仍然复用 zod，不写第二套校验逻辑。
 */
import { z } from "zod";
import { SCHEMA_VERSION } from "./constants";
import { DocSchema, type Doc } from "./doc";
import { describeIssues } from "./parse";

const VersionProbe = z.object({ version: z.number().int().min(0) });

export class UnsupportedVersionError extends Error {
  constructor(readonly version: number) {
    super(`不支持的文档版本 ${version}，当前版本为 ${SCHEMA_VERSION}`);
    this.name = "UnsupportedVersionError";
  }
}

/** 当前只有 v1；新增版本时在此处按 version 逐级升级，再统一 parse */
export function migrateToCurrent(input: unknown): Doc {
  const probe = VersionProbe.safeParse(input);
  if (!probe.success) {
    throw new Error(`无法识别文档版本：${describeIssues(probe.error)}`);
  }
  const from = probe.data.version;
  if (from === SCHEMA_VERSION) {
    return DocSchema.parse(input);
  }
  throw new UnsupportedVersionError(from);
}
