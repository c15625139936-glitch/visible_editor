/**
 * 占位入口。X01 只建包骨架；ElementRenderer / RenderContext / SceneRenderer /
 * renderToCanvas 等契约与实现由 X05–X07 在此目录下补齐。
 *
 * 依赖边界（见 docs/技术方案/01 第 6 节、02 第 4 节 C3/C4）：
 * 允许 @repo/schema、@repo/element-spec、react（peer）；
 * 禁止 editor-core / editor-ui / ui / data / apps / 直接 fetch。
 */
export const PACKAGE_NAME = "@repo/renderer";
export const PACKAGE_STAGE = "scaffold" as const;
