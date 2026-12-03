/**
 * data 层的错误模型（T04 / CHG-029 D1、D2）。
 *
 * 一律用 `DataResult<T>` 承载成功/失败，**不抛异常**：断网、冲突、404 都是正常业务态。
 * 冲突（`CONFLICT`）时 `cause` 承载 `{ readonly current: DocRecord }`，
 * 供 T24 做合并——**不许把服务器记录拼进 `message` 字符串**（字符串没法用）。
 */

export type DataErrorCode =
  | "NOT_FOUND"
  | "CONFLICT"
  | "UNAUTHORIZED"
  | "VALIDATION"
  | "NETWORK"
  | "UNKNOWN";

export type DataError = {
  readonly code: DataErrorCode;
  readonly message: string;
  readonly cause?: unknown;
};

export type DataResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: DataError };
