---
trigger: always_on
alwaysApply: true
---

# 00 · 项目总规则

适用范围：全仓。

## 语言与形态

- 源码一律 TypeScript，`strict` 打开；不写 `.js` 源文件。
- 全仓 ESM（`"type": "module"`）。需要 CJS 消费方时靠构建产物解决，不改源码模块制式。
- 包名统一 `@repo/<目录名>`，`private: true`。对外发布不在本阶段目标内。
- 文件名 kebab-case，类型 / 组件 PascalCase，函数 camelCase。
- 禁止 `any`、`@ts-ignore`、`@ts-expect-error`（确有需要必须写理由注释）。收窄用 `unknown` + 类型守卫。
- 代码、注释、文档里不要 emoji。

## 目录纪律

- 新包只能加在 `packages/` 或 `apps/` 下，并同时改三处：`05-任务清单.md` 的包表、`01-技术架构.md` 的依赖规则、`03-架构变更记录.md` 的 CHG 条目。**先登记再建目录。**
- `configs/` 是开发期工具目录，**不是** workspace 包，不要给它写 `package.json` 的 `exports`。
- 任何跨包 import 都必须是包名（`@repo/schema`），禁止 `../../packages/schema/src` 这种相对穿透。

## 改动的默认姿势

- 优先改现有文件，不新建平行实现。
- 要替换一段实现时，**同一次提交里删掉旧的**。留两套实现是最难排查的债务。
- 一次提交只做一件事；重构与功能不混。
- 动 `schema` 之前先想清楚要不要升 `SCHEMA_VERSION` 与写 migrate。

## 不确定时

- 先读 `docs/技术方案/01-技术架构.md` 与 `02-元素扩展点技术方案.md`，再动手。
- 文档与代码冲突时，先判断哪边是"决策"、哪边是"漏改"，不要默默按代码写。
- 拿不准就问，不要靠猜测扩大改动范围。
