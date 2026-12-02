/**
 * 唯一的校验入口。上层只调这三个函数，
 * 不允许再出现 if (!doc.title) throw … 这类手写校验。
 */
import { z } from "zod";
import { DocSchema, type Doc } from "./doc";

/** 校验失败即抛出 ZodError，携带全部 issue */
export function parseDoc(input: unknown): Doc {
  return DocSchema.parse(input);
}

/** 需要分支处理时用这个，返回值自带 success 判别 */
export function safeParseDoc(input: unknown) {
  return DocSchema.safeParse(input);
}

/** 面向日志与界面的可读错误摘要 */
export function describeIssues(error: z.ZodError): string {
  return z.prettifyError(error);
}

/** 面向表单/属性面板的结构化错误树 */
export function issuesAsTree(error: z.ZodError) {
  return z.treeifyError(error);
}
