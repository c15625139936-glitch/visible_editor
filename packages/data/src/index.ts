/**
 * `@repo/data` 对外出口（T04）。
 *
 * 本波次只冻结形状：错误模型（errors）与 19 个方法签名（api：T41 加 3 个版本历史、T42 加 4 个回收站），无实现。
 * 依赖方向 `schema ← data ← apps/*`；这里只 value-import schema 的类型。
 */
export * from "./errors";
export * from "./api";
export { createDataApi } from "./create-data-api";
export * from "./draft";
export * from "./autosave";
