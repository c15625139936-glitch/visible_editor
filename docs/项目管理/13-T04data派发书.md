# T04 派发书 · data 层 12 个函数签名

> 批次 W0-B · 角色 R5 · 包 `@repo/data` · 前置 T01（已 merged）
> 裁定依据：[`03-架构变更记录.md`](../技术方案/03-架构变更记录.md) CHG-029
> 台账行：`07-任务台账.csv` → `T04`；`05` / `06` 的 T04 行已挂本文链接

## 0 一句话

**只冻结形状，不写实现。** 这一刀交付的是 12 个方法的签名、返回类型、错误模型；方法体一个都不写，`@repo/data` 不新增任何运行时依赖。

理由：T23 要按这 12 个签名去实现（"12 个函数实现"是它的验收），T24 的乐观锁要靠 `saveDoc` 的冲突返回。**先把形状钉死，再让人去填**——反过来的话，实现者会按自己顺手的方式造类型，最后 UI 层要迁就它。

## 1 边界

| 允许 | 禁止 |
| --- | --- |
| 新增 `packages/data/src/api.ts`（类型 + 接口声明）、`errors.ts`（错误码与结果类型） | 写任何方法实现（`{ return ... }`） |
| 改 `packages/data/src/index.ts` 的导出 | 执行 `pnpm add`；`package.json` 的依赖条目数变化 |
| 引用 `@repo/schema` 的 `Doc` 类型 | 源码出现 `fetch` / `supabase` / `localStorage` / `WebSocket` 字样 |
| 类型别名 `CreateDataApi` 声明 | 改 `schema` / `engine` / `editor-core` 任何文件 |

`@repo/data` 的依赖方向是 `schema ← data ← apps/*`（硬规则）。本任务只许加 `schema` 一条 value-import 依赖；不许出现 React。

### 1.1 预装依赖的口径（别再撞这面墙）

`packages/data/package.json` 里**已经有** `@supabase/supabase-js: catalog:`（骨架期就躺在那里，不是本次装的）。本任务对它只有一句规定：

> **保留，不 import，不删。**

「不装依赖」= 不执行 `pnpm add`、不动依赖条目数；**不是**把已有的删掉。删依赖会牵动 `pnpm-lock.yaml`，那是 T23 决定「查询层到底用 supabase-js 还是走 REST」时才做的事，不属于「只冻结签名」的范围。源码里出现 `supabase` 字样（含 import 与注释）一律算 A4 失败。

## 2 第 0 步：实测现状（**不要照抄下面的"预期"**）

```bash
ls packages/data/src
grep -rn "export" packages/data/src/index.ts
grep -rn "supabase\|@supabase" packages/data package.json
```

**本派发书的现状描述来自助手侧的骨架仓库，不代表你的工作区。** 三条实测结果请先回报：① `src/` 里已有什么文件；② `index.ts` 现在导出什么；③ 是否已有 supabase 相关依赖或代码。**与本节描述不符时先报告，不改代码。**

## 3 六个裁定（全文见 CHG-029）

| # | 裁定 | 理由 |
| --- | --- | --- |
| D1 | 一律返回 `DataResult<T>`，**不抛异常** | 断网、冲突、404 都是正常业务态；抛异常会逼每个调用点写 try/catch，且漏一个就是白屏 |
| D2 | 写文档用 `expectedVersion`（整数），冲突返回 `CONFLICT` 并**带回服务器当前记录** | T24 断网重连不丢改动，靠的是"能看见对方的版本再决定"，不是靠重试 |
| D3 | 所有时间一律**整数毫秒**，字段名以 `Ms` 结尾；不接受 `Date`、不接受 ISO 字符串 | 不变量④。ISO 字符串进 JSON 就会有时区歧义，一歧义就漂 8 小时 |
| D4 | 按资源分组：项目 4 / 文档 2 / 素材 6，读写分开；**不提供万能 save** | "万能 save"是下一个"第二个真相源" |
| D5 | 素材上传**两段式**：`beginAssetUpload` → `commitAssetUpload` | 文件不能进 JSON 文档；文档只存 `assetId` 与尺寸/时长。一段式上传会让进度、失败重传、大文件全部无处表达 |
| D6 | 素材 URL 单独有 `getAssetUrl`，返回 `{ url, expiresAtMs }` | 签名 URL 有效期短，长会话里必须能刷新；把它塞进 `getAsset` 返回体会导致"存着旧 URL 一直 403" |

## 4 交付形状

`packages/data/src/errors.ts`：

```ts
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
```

`packages/data/src/api.ts`：

```ts
import type { Doc } from "@repo/schema";

export type ProjectId = string;
export type AssetId = string;

export type Project = {
  readonly id: ProjectId;
  readonly name: string;
  readonly canvas: { readonly width: number; readonly height: number };
  readonly updatedAtMs: number;
};

export type ProjectSummary = {
  readonly id: ProjectId;
  readonly name: string;
  readonly updatedAtMs: number;
};

export type DocRecord = {
  readonly projectId: ProjectId;
  readonly doc: Doc;
  readonly version: number;
  readonly updatedAtMs: number;
};

export type Asset = {
  readonly id: AssetId;
  readonly projectId: ProjectId;
  readonly fileName: string;
  readonly mimeType: string;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
  readonly durationMs?: number;
  readonly createdAtMs: number;
};

export type AssetSummary = Omit<Asset, "durationMs"> & {
  readonly durationMs?: number;
};

export type AssetUrl = {
  readonly url: string;
  readonly expiresAtMs: number;
};

export type BeginAssetUploadInput = {
  readonly projectId: ProjectId;
  readonly fileName: string;
  readonly mimeType: string;
  readonly byteSize: number;
};

export type BeginAssetUploadResult = {
  readonly assetId: AssetId;
  readonly uploadUrl: string;
  readonly expiresAtMs: number;
};

export type CommitAssetUploadMeta = {
  readonly width: number;
  readonly height: number;
  readonly durationMs?: number;
};

export interface DataApi {
  listProjects(): Promise<DataResult<ProjectSummary[]>>;
  getProject(projectId: ProjectId): Promise<DataResult<Project>>;
  createProject(input: { readonly name: string }): Promise<DataResult<Project>>;
  updateProjectSettings(
    projectId: ProjectId,
    patch: { readonly name?: string; readonly canvas?: { width: number; height: number } },
  ): Promise<DataResult<Project>>;

  getDoc(projectId: ProjectId): Promise<DataResult<DocRecord>>;
  saveDoc(
    projectId: ProjectId,
    doc: Doc,
    expectedVersion: number,
  ): Promise<DataResult<DocRecord>>;

  listAssets(projectId: ProjectId): Promise<DataResult<AssetSummary[]>>;
  getAsset(assetId: AssetId): Promise<DataResult<Asset>>;
  getAssetUrl(assetId: AssetId): Promise<DataResult<AssetUrl>>;
  beginAssetUpload(input: BeginAssetUploadInput): Promise<DataResult<BeginAssetUploadResult>>;
  commitAssetUpload(
    assetId: AssetId,
    meta: CommitAssetUploadMeta,
  ): Promise<DataResult<Asset>>;
  deleteAsset(assetId: AssetId): Promise<DataResult<void>>;
}

export type CreateDataApi = (deps: DataDeps) => DataApi;

export type DataDeps = {
  readonly now: () => number;
};
```

**12 个方法在 `DataApi` 上，计数以接口成员为准**。`DataDeps` 先只留 `now`，别提前绑定 Supabase 客户端——绑定是 T23 的事，这里只需要一个可注入的时间源（同 T10 的做法：时钟只许注入）。

`CONFLICT` 的结构要求：`DataError` 里 `cause` 必须能承载 `{ readonly current: DocRecord }`。T23 实现时用 `cause: { current }`，**不许把服务器记录拼进 `message` 字符串**。

## 5 验收 A1–A6

| # | 断言 | 怎么验 |
| --- | --- | --- |
| A1 | `tsc --noEmit` 通过（根 `pnpm typecheck` 全绿） | 跑门禁 |
| A2 | `DataApi` 成员数 **恰好 12** | `grep -c "Promise<DataResult" packages/data/src/api.ts` → 12 |
| A3 | 零实现体 | `grep -rn "=> {\|{ *return\|async " packages/data/src/api.ts` → 空（`exit=1`） |
| A4 | 零 import、零新增依赖 | `grep -rn "supabase\|fetch(\|localStorage\|WebSocket" packages/data/src` → 空；`package.json` 的 `dependencies` 条目数与交付前一致（**允许 `@supabase/supabase-js` 已在，只是不许 import**） |
| A5 | 时间字段一律 `Ms` 后缀 | `grep -En "(At|Time|Date)\b" packages/data/src/api.ts` → 空（除 `now` 与注释） |
| A6 | 反证（防 grep 失效） | 同模式在 `packages/schema/src` 跑一遍，**应有命中**，证明命令真的在执行；BRE 下 `{}` 是字面量，需 `-E` |

A3/A4/A5 这类空输出断言，**必须配 A6 反证**。空输出不等于干净，可能等于命令没生效——这条以前踩过。

## 6 禁止清单

- 不写实现、不装依赖、不写 `fetch`；
- 不把 `Project` 塞进 `schema`（`Project` 是存储概念，不是文档模型）；
- 不新增 `createdAt` / `updatedAt`（一律 `...Ms`）；
- 不给 `saveDoc` 加"自动合并"参数——冲突怎么解是 T24 的策略，不是 data 的职责；
- 不改 `schema` 里的 `Doc`。

## 7 交接格式

```
## 第 0 步实测
packages/data/src 原状：…；index.ts 原导出：…；supabase 相关：有/无

## 交付
- 新增文件：api.ts（N 行）、errors.ts（M 行）
- index.ts 导出变更：…
- DataApi 成员数与清单：12 / …

## 验收 A1–A6
A1 …（tsc 输出）
A2 计数：…
A6 反证命中在哪几行：…

## 门禁
pnpm build → ? ；pnpm typecheck → ? ；pnpm test --force → ?（总数 ?）

## 偏离与理由
```

## 8 派发口令

```
读 docs/项目管理/13-T04data派发书.md 与 03 的 CHG-029。

先跑第 2 节三条命令，回报 packages/data 的实际原状，不符先停下报告。
只写类型与接口声明，不写实现、不装依赖、不出现 fetch/supabase/localStorage。
DataApi 恰好 12 个方法，签名与第 4 节逐字一致。
按 A1–A6 验收，A3/A4/A5 的空输出必须配 A6 反证。
按第 7 节格式交接。
```
