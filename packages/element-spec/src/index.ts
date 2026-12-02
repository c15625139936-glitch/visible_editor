/**
 * 占位入口。X01 只建包骨架，字段契约（FieldSpec / ElementSpec / 注册表）
 * 由 X02 在此目录下追加 types.ts / registry.ts 后重写本文件。
 *
 * 依赖边界（见 docs/技术方案/01 第 6 节、02 第 4 节 C1/C2）：
 * 只允许 @repo/schema，禁止 React / DOM / ui / editor-ui / renderer / 网络。
 */
export const PACKAGE_NAME = "@repo/element-spec";
export const PACKAGE_STAGE = "scaffold" as const;
