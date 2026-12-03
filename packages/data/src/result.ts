/**
 * 错误模型工具（CHG-033 D7）：**全仓唯一**写 `DataErrorCode` 字面量与 PG/PostgREST 码映射的地方。
 *
 * 一律产出 `DataResult`，绝不抛（CHG-029 D1）；人类可读的 `message` 不含服务器结构化信息，
 * 原始错误进 `cause`（与 CHG-029 D2 同向：字符串装不下结构化数据）。
 */
import type { DataError, DataErrorCode, DataResult } from "./errors";

/** 成功包装。 */
export function ok<T>(data: T): DataResult<T> {
  return { ok: true, data };
}

/** 失败包装。 */
export function fail<T>(error: DataError): DataResult<T> {
  return { ok: false, error };
}

/**
 * PG SQLSTATE / PostgREST code -> DataErrorCode。
 * 23514（check 违反）= "你给的数据不对" -> VALIDATION；23505（unique）= "别人先占了" -> CONFLICT。
 * 这一对最容易被写反，单独列出便于 A6 断言不串。
 */
const CODE_MAP: Readonly<Record<string, DataErrorCode>> = {
  "23505": "CONFLICT", // unique：storage_path 重复、docs 并发 insert
  "23514": "VALIDATION", // check：assets_path_consistent、version > 0、size_bytes >= 0
  "42501": "UNAUTHORIZED", // RLS 权限不足
  PGRST301: "UNAUTHORIZED", // 缺 JWT
  PGRST116: "NOT_FOUND", // .single() 0 行
};

const HUMAN: Readonly<Record<DataErrorCode, string>> = {
  CONFLICT: "数据已被其他会话修改",
  VALIDATION: "数据不满足约束",
  UNAUTHORIZED: "未授权或权限不足",
  NOT_FOUND: "记录不存在",
  NETWORK: "网络不可达",
  UNKNOWN: "未知错误",
};

const NETWORK_TOKENS = ["fetch failed", "ENOTFOUND", "ETIMEDOUT"] as const;

function readCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null) {
    const code = (error as { readonly code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return undefined;
}

function readMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null) {
    const message = (error as { readonly message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return "";
}

/** 把任意来源（PostgrestError / StorageApiError / TypeError / 其它）翻译成 DataError。 */
export function toDataError(error: unknown): DataError {
  const code = readCode(error);
  const mapped = code !== undefined ? CODE_MAP[code] : undefined;
  if (mapped !== undefined) {
    return { code: mapped, message: HUMAN[mapped], cause: error };
  }
  const message = readMessage(error);
  if (NETWORK_TOKENS.some((token) => message.includes(token))) {
    return { code: "NETWORK", message: HUMAN.NETWORK, cause: error };
  }
  return { code: "UNKNOWN", message: HUMAN.UNKNOWN, cause: error };
}

/** 直接把任意错误变成失败的 DataResult。 */
export function toResult<T>(error: unknown): DataResult<T> {
  return fail<T>(toDataError(error));
}
