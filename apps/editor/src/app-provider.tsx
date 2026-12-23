/**
 * EditorProvider（T30 · CHG-026 第 2 节）。
 *
 * 单一状态源：本文件持有**唯一一份** `doc: Doc` 与 `selectedElementId`，
 * 通过 context 下发。子组件不许各存 element 副本——右栏拿副本改不回画布，
 * 就是"选中态与画布不同步"的起点（T31 还要在这个结构上做场景联动）。
 *
 * 写入只有一条路（裁定二）：全文件仅 `applyChanges` 里出现**一次** `store.commit`。
 * - `patchField(id, path, value)` 是面板用的单字段入口，转发给 `applyChanges`；
 * - `patchFields(id, changes)` 是批量入口，供画布一次拖动落地时用
 *   （`transform.x` + `transform.y` 必须是一次写入，见裁定三与 A5）。
 * 二者都只调 `applyChanges`，`apps/editor` 不会出现第二处 `store.commit`。
 *
 * 面板写入一律落元素本体（裁定一）：`path` 原样喂给 `setFieldValue`，
 * 绝不写 `props`。schema 的 Element 是 strictObject 且没有 `props` 字段，
 * 一旦往元素上塞 `props`，下一次 `parseDoc` 直接判非法——所以这里是天然约束，
 * 不需要额外分支去"避免写 props"。
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Canvas, Doc, Element, Scene } from "@repo/schema";
import type { KeyframeSelection } from "@repo/editor-ui";
import { getFieldValue, setFieldValue } from "@repo/element-spec";
import { applyCommand, createStore } from "@repo/editor-core";
import type { DocCommand, DocStore, HistoryDepth } from "@repo/editor-core";
import { createAutosave, isShareTokenLive, readDraft } from "@repo/data";
import type { ShareTier } from "@repo/data";
import type { PlayStats } from "./play-stats.ts";
import { uniqueElementId } from "@repo/editor-core";
import { createShareSlug, shareExpiresAt } from "./share-flow.ts";
import { isEditableTarget, shortcutIntent } from "./shortcuts.ts";
import { planElementDuplicateMany, planElementRemoveMany } from "./element-manage.ts";
import { expandGroupSelection, planGroupPrune } from "./grouping.ts";
import { planAutoDurations } from "./scene-duration.ts";
import type {
  AssetPublicUrl,
  AssetSummary,
  Autosave,
  AutosaveStatus,
  DataResult,
  DocVersionSummary,
  StorageLike,
} from "@repo/data";
import { defaultStorage } from "./save-session.ts";
import { sameValue } from "./value-guards.ts";
import type { SaveTarget } from "./save-session.ts";

/** 一次字段改动：[点分路径, 新值]；路径口径与 Inspector 的 `field.key` 完全一致 */
export type FieldChange = readonly [path: string, value: unknown];

/** 首场景下标：`selectedSceneId` 失效（换文档 / 该场景已被删）时的回退目标 */
const CANVAS_SCENE_INDEX = 0;

/** 回收站面板要的三列；由 `TrashOps` 的返回映射过来，界面不直接用库行形状。 */
export interface TrashListingItem {
  readonly projectId: string;
  readonly name: string;
  readonly deletedAtMs: number;
}

/** T42-b：回收站三个动作。`removeCurrent` 只作用于当前打开的项目（编辑器一次只开一个）。 */
export interface TrashSource {
  readonly list: () => Promise<DataResult<TrashListingItem[]>>;
  readonly restore: (projectId: string) => Promise<DataResult<{ readonly restored: true }>>;
  readonly removeCurrent: () => Promise<DataResult<{ readonly deletedAtMs: number }>>;
}

export interface AssetsSource {
  readonly list: () => Promise<DataResult<AssetSummary[]>>;
  /** 长期地址（`/object/public/…`）；签名 URL 不能进文档，见 docs 122 */
  readonly url: (assetId: string) => Promise<DataResult<AssetPublicUrl>>;
  /**
   * 缩略图地址（T38-a）：由原图的 public URL 推出（同目录 `thumb.webp`），不额外查库。
   * 取不到时返回失败——面板会降级成类型图标，不把破图挂在列表里。
   */
  readonly thumbUrl: (assetId: string) => Promise<DataResult<AssetPublicUrl>>;
  /** 删素材。已经在 doc 里被引用的素材由调用方（面板）先拦，这一层不管引用 */
  readonly remove: (assetId: string) => Promise<DataResult<void>>;
  /**
   * 上传（`AST-02`）：三段（begin → 直传 → commit）在 data 层与 `asset-upload.ts`，
   * 这里只把「一个 File 进、一个结果出」暴露给面板——面板不该知道签名地址长什么样。
   */
  readonly upload: (file: File) => Promise<DataResult<{ readonly assetId: string; readonly thumbFailed?: true }>>;
}

export interface EditorContextValue {
  doc: Doc;
  /** 画布当前渲染的场景（由 `selectedSceneId` 派生，失效时回退首场景） */
  scene: Scene;
  /** 当前选中场景 id；画布、时间轴 L2、左栏高亮都由它派生（T31） */
  selectedSceneId: string;
  /** 切换场景，并清空元素选中态——元素只在其所属场景内存在（T31 判据） */
  selectScene: (sceneId: string) => void;
  /** 播放头作品毫秒（暂停态拖动 ruler 得到）；0 为作品起点 */
  playheadMs: number;
  /** 拖动播放头：夹到 [0,总时长] 并按毫秒切到所在场景（画布与左栏同源） */
  seekTo: (ms: number) => void;
  /** 作品级画布（尺寸与换算基准的唯一来源） */
  canvas: Canvas;
  /** 主选中 = 多选集合的末位；右栏、Inspector、画布命中框跟它（T15-a） */
  selectedElementId: string | null;
  /** 多选集合：顺序 = 点选顺序，空数组表示未选中（T15-a） */
  selectedElementIds: readonly string[];
  /** 从当前场景按 id 查出的那一个元素本体（不是副本） */
  selectedElement: Element | null;
  /** 集合里仍存在于当前场景的元素，按集合顺序（T15-a） */
  selectedElements: readonly Element[];
  /** 替换式追加/移除（Shift 点选）：已在集合内则移除，否则追加到末位 */
  selectToggle: (id: string) => void;
  /** 整体替换集合（框选 / 全选）：空数组等于取消选中 */
  selectMany: (ids: readonly string[]) => void;
  /** 只改选中态；null 表示点空白取消选中 */
  select: (id: string | null) => void;
  /** L4-c 选中的关键帧；null 表示未选（右栏不显示关键帧区） */
  selectedKeyframe: KeyframeSelection | null;
  /** 选中 / 取消选中一条关键帧（单击时间轴圆点触发） */
  selectKeyframe: (target: KeyframeSelection | null) => void;
  /** TML-10b2 选中的音频条 id；null 表示未选（右栏不显示音频区） */
  selectedAudioId: string | null;
  /** 选中 / 取消选中一条音频条（单击时间轴音频块触发） */
  selectAudio: (target: { readonly sceneId: string; readonly audioId: string } | null) => void;
  /** T52 裁剪态：正在裁剪的元素 id；null = 不在裁剪 */
  cropElementId: string | null;
  /** 进入裁剪态（右栏「裁剪」按钮）；同一时刻只裁一个元素 */
  startCrop: (elementId: string) => void;
  /** 退出裁剪态：应用、取消、点别处都走它 */
  endCrop: () => void;
  /** T33-c 2a 保存状态；未注入 saveTarget 时为 null（界面不展示保存徽标） */
  saveStatus: AutosaveStatus | null;
  /** T33-c 2b 冲突时服务器版本号；无冲突为 null */
  saveConflict: { readonly version: number } | null;
  /** T33-c 2b 挂载时同步读到的本地草稿（只给恢复入口用） */
  saveDraftOffer: { readonly savedAtMs: number } | null;
  /** 采纳服务器版本（覆盖本地内容），解除冲突 */
  acceptServerDoc: () => void;
  /** 恢复本地草稿：写入文档并立刻发一次保存 */
  restoreDraft: () => void;
  /** 丢弃本地草稿，文档保持不动 */
  discardDraft: () => void;
  /** T41-b 版本历史入口；未注入 `saveTarget.versions` 时为 null（顶栏不出现「历史」按钮） */
  versionHistory: VersionHistorySource | null;
  trash: TrashSource | null;
  /** T36-c 分享入口；未注入 `saveTarget.share` 时为 null（顶栏只能复制本地预览链接） */
  share: ShareSource | null;
  /** CAN-01b 素材库；未注入 `saveTarget.assets` 时为 null（顶栏不出现「素材库」按钮） */
  assets: AssetsSource | null;
  /** 面板单字段写回（落元素本体） */
  patchField: (elementId: string, path: string, value: unknown) => void;
  /** 批量写回：同一元素的多条路径合并成一次 doc 变更（拖动落地用） */
  patchFields: (elementId: string, changes: readonly FieldChange[]) => void;
  /** 撤销一步；空栈时无副作用（store 直接返回 null） */
  undo: () => void;
  /** 重做一步；无分支时无副作用 */
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** 依次应用命令序列；任一条失败即整体放弃（不 commit），成功时合并成**一次**历史 */
  applyDocCommands: (commands: readonly DocCommand[], label: string) => boolean;
  /**
   * 整份文档替换（`P-07` 工程导入）。压一条历史，`Cmd+Z` 能退回导入前——
   * 导入是"换掉整份作品"，按错一次的代价最大，必须可撤。
   */
  replaceDoc: (doc: Doc, label: string) => void;
  /** 最近一次命令失败的原因；任何一次成功提交都会清空 */
  commandError: CommandErrorInfo | null;
  dismissCommandError: () => void;
  /** 映射层（非命令层）拒绝时的上报口，复用同一条提示条 */
  reportCommandError: (label: string, message: string) => void;
}

export interface CommandErrorInfo {
  readonly label: string;
  readonly message: string;
  readonly kind: "VALIDATION" | "NOT_FOUND";
  /** 失败命令的 kind；映射层上报（reportCommandError）时三项定位信息一律为 null */
  readonly commandKind: string | null;
  readonly elementId: string | null;
  /** 失败命令在本批里的下标（0 基）与总条数，单条命令时为 0 / 1 */
  readonly commandIndex: number | null;
  readonly commandCount: number | null;
}

/**
 * T41-b 版本历史：provider 只暴露「列清单 / 回滚 / 当前基线」三件事。
 *
 * `rollback` 的内部顺序是固定的：先 `adopt` 会话基线，再 `store.replace(doc)`。
 * 反过来的话，换文档会让 autosave 先排一次以旧基线为准的保存（随后虽被清掉，但白算一轮）。
 */
export type VersionHistorySource = {
  readonly list: (limit?: number) => Promise<DataResult<DocVersionSummary[]>>;
  readonly rollback: (targetVersion: number) => Promise<DataResult<{ readonly version: number }>>;
  readonly currentVersion: () => number;
};

/**
 * T36-c 分享来源。
 *
 * `currentVersion` 暴露给界面是为了**先判后调**：版本为 0（云端还没建行）或
 * 正处在 pending/saving 时，界面必须在发请求之前就拦住并给出人话原因，
 * 否则会建出一条钉在旧版本的令牌——链接能打开，但内容是上一版，这比失败更难发现。
 */
/** 建分享时由界面选的档位与下载开关（`T61`）；expiresAtMs / slug 由 provider 按档位补 */
export type ShareDraftInput = {
  readonly kind: ShareTier;
  readonly downloadAllowed: boolean;
};

export type ShareLive = {
  readonly token: string;
  readonly docVersion: number;
  readonly expiresAtMs: number | null;
  readonly kind: ShareTier;
  readonly slug: string | null;
  readonly downloadAllowed: boolean;
};

export type ShareSource = {
  /** 当前会话基线版本（0 = 云端尚未建行） */
  readonly currentVersion: () => number;
  readonly create: (
    draft: ShareDraftInput,
  ) => Promise<
    DataResult<{
      readonly token: string;
      readonly version: number;
      readonly expiresAtMs: number | null;
      readonly kind: ShareTier;
      readonly slug: string | null;
      readonly downloadAllowed: boolean;
    }>
  >;
  /** 当前生效的那一条令牌（没有则 null）。一项目一活令牌，所以这是全量而不是"第一页" */
  /**
   * `expiresAtMs` 原样回传（T36-g）：null = 历史链接（不限期），数字 = 到期时刻。
   * 界面据此分开说两种话——把老链接也说成"7 天内有效"是撒谎。
   */
  readonly live: () => Promise<DataResult<ShareLive | null>>;
  /** 撤回指定令牌；已撤回过的令牌再撤会得到 NOT_FOUND，界面据此换文案而不是报错重试 */
  readonly revoke: (token: string) => Promise<DataResult<void>>;
  /**
   * `P-08` 访问统计（可选）。没配 `VITE_SUPABASE_ACCESS_TOKEN` 的宿主可以不注入——
   * 那时顶栏不出现「访问统计」，而不是出现一个点开就报错的入口。
   */
  readonly stats?: ((token: string, days: number | null) => Promise<DataResult<PlayStats>>) | undefined;
};

const EditorContext = createContext<EditorContextValue | null>(null);

export interface EditorProviderProps {
  initialDoc: Doc;
  children: ReactNode;
  /** 初始选中元素 id；装配测试与默认选中用，缺省为未选中 */
  initialSelectedId?: string | null | undefined;
}

function findElement(scene: Scene, id: string): Element | undefined {
  return scene.elements.find((element) => element.id === id);
}

export function EditorProvider({
  initialDoc,
  children,
  initialSelectedId = null,
  saveTarget,
}: EditorProviderProps): ReactNode {
  /** 历史栈只在这里有一份：createStore 无副作用，StrictMode 下重建也不会串状态 */
  const storeRef = useRef<DocStore | null>(null);
  const [commandError, setCommandError] = useState<CommandErrorInfo | null>(null);
  const store = storeRef.current ?? createStore(initialDoc);
  storeRef.current = store;

  const [doc, setDoc] = useState<Doc>(() => store.getDoc());
  const [depth, setDepth] = useState<HistoryDepth>(() => store.getDepth());
  /** 多选集合：顺序 = 点选顺序，末位是主选中；替换式 select 仍只写一条 */
  const [selectedElementIds, setSelectedElementIds] = useState<readonly string[]>(
    initialSelectedId === null ? [] : [initialSelectedId],
  );
  const [selectedKeyframe, setSelectedKeyframe] = useState<KeyframeSelection | null>(null);
  /** TML-10b2：选中的音频条（只存 id，本体每次从 doc 查，避免持有副本） */
  /** T52：裁剪态只活在 UI 里，不进文档、不进历史（应用时才落一条 element.patch） */
  const [cropElementId, setCropElementId] = useState<string | null>(null);
  const [selectedAudio, setSelectedAudio] = useState<{
    readonly sceneId: string;
    readonly audioId: string;
  } | null>(null);
  const [selectedSceneId, setSelectedSceneId] = useState<string>(() =>
    firstSceneIdOf(store.getDoc()),
  );
  /** 写入站点靠它定位场景；走 ref 是为了让 applyChanges 不随切场景重建 */
  const [playheadMs, setPlayheadMs] = useState(0);
  const sceneIdRef = useRef<string>(selectedSceneId);
  sceneIdRef.current = selectedSceneId;

  const scene = sceneOf(doc, selectedSceneId);
  /** 主选中 = 集合末位（最近点的那一个）：右栏与 Inspector 都跟它 */
  const selectedElementId = selectedElementIds[selectedElementIds.length - 1] ?? null;
  const selectedElement =
    selectedElementId === null ? null : (findElement(scene, selectedElementId) ?? null);
  const selectedElements = selectedElementIds
    .map((id) => findElement(scene, id))
    .filter((element): element is Element => element !== undefined);

  // 换源（`?doc=` 或远端加载完成）时重置历史，否则栈里挂的还是旧文档的快照
  useEffect(() => {
    if (store.getDoc() !== initialDoc) store.reset(initialDoc);
  }, [store, initialDoc]);

  // 选中场景被删（或换成了不含它的文档）时回落首场景，避免画布读 undefined
  useEffect(() => {
    if (doc.scenes.some((item) => item.id === selectedSceneId)) return;
    setSelectedSceneId(firstSceneIdOf(doc));
  }, [doc, selectedSceneId]);

  // 集合里残留的失效 id（元素被删 / 换文档 / 换场景）要清掉，否则多选命令会找到不存在的目标
  // 裁剪态跟着选中走：换了元素 / 取消选中 / 元素被删，都要退出，
  // 否则浮层会挂在一个已不属于当前选中的框上
  useEffect(() => {
    if (cropElementId !== null && cropElementId !== selectedElementId) setCropElementId(null);
  }, [cropElementId, selectedElementId]);

  useEffect(() => {
    if (selectedElementIds.length === 0) return;
    const alive = selectedElementIds.filter((id) => findElement(scene, id) !== undefined);
    if (alive.length === selectedElementIds.length) return;
    setSelectedElementIds(alive);
  }, [scene, selectedElementIds]);

  // TML-10b2：选中的音频条被删（或换场景 / 换文档）时清掉，否则右栏会改一条不存在的 cue
  useEffect(() => {
    if (selectedAudio === null) return;
    const owner = doc.scenes.find((item) => item.id === selectedAudio.sceneId);
    if (owner !== undefined && owner.audio.some((cue) => cue.id === selectedAudio.audioId)) return;
    setSelectedAudio(null);
  }, [doc, selectedAudio]);

  // store 是文档与历史深度的唯一通知源；卸载时退订
  useEffect(
    () =>
      store.subscribe((next) => {
        setDoc(next);
        const nextDepth = store.getDepth();
        setDepth((prev) =>
          prev.undo === nextDepth.undo && prev.redo === nextDepth.redo ? prev : nextDepth,
        );
      }),
    [store],
  );

  /** T33-c 2a/2b 保存会话：有 saveTarget 才建；所有写入 / 撤销 / 重做都经 store 订阅喂给它 */
  const saveRef = useRef<Autosave | null>(null);
  const saveStorageRef = useRef<StorageLike | null>(null);
  const saveProjectIdRef = useRef<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<AutosaveStatus | null>(null);
  const [saveDraftOffer, setSaveDraftOffer] = useState<{ readonly savedAtMs: number } | null>(null);

  useEffect(() => {
    const target = saveTarget;
    if (target === undefined) {
      saveRef.current = null;
      saveStorageRef.current = null;
      saveProjectIdRef.current = null;
      setSaveStatus(null);
      setSaveDraftOffer(null);
      return;
    }
    const storage = target.storage ?? defaultStorage();
    const auto = createAutosave({
      api: target.api,
      storage,
      now: () => Date.now(),
    });
    saveRef.current = auto;
    saveStorageRef.current = storage;
    saveProjectIdRef.current = target.projectId;
    const draft = readDraft(storage, target.projectId);
    setSaveDraftOffer(draft === null ? null : { savedAtMs: draft.savedAtMs });
    const unsubscribe = auto.subscribe((next) => {
      setSaveStatus(next);
      if (next.state === "saved") setSaveDraftOffer(null);
    });
    setSaveStatus(auto.status());
    void auto.hydrate(target.projectId);
    return () => {
      unsubscribe();
      auto.flushToDraft();
      if (saveRef.current === auto) saveRef.current = null;
    };
  }, [saveTarget]);

  useEffect(
    () =>
      store.subscribe((next) => {
        saveRef.current?.onChange(next);
      }),
    [store],
  );

  const saveConflict =
    saveStatus?.conflict === undefined
      ? null
      : { version: saveStatus.conflict.current.version };

  /** T33-c 2b：采纳服务器版本——先让文档回到服务器内容，再让会话把基线推上去 */
  const acceptServerDoc = useCallback((): void => {
    const auto = saveRef.current;
    const current = auto?.status().conflict?.current;
    if (auto === null || current === undefined) return;
    store.replace(current.doc);
    auto.acceptServer();
  }, [store]);

  /** T33-c 2b：恢复草稿——文档换成草稿内容并立刻发一次保存（hydrate 本身不排定时器） */
  const restoreDraft = useCallback((): void => {
    const auto = saveRef.current;
    const storage = saveStorageRef.current;
    const projectId = saveProjectIdRef.current;
    if (auto === null || storage === null || projectId === null) return;
    const draft = readDraft(storage, projectId);
    if (draft === null) return;
    store.replace(draft.doc);
    setSaveDraftOffer(null);
    void auto.flush();
  }, [store]);

  /** T33-c 2b：丢弃本地草稿，只清存储与提示，文档不动 */
  const discardDraft = useCallback((): void => {
    saveRef.current?.discardDraft();
    setSaveDraftOffer(null);
  }, []);

  /** T41-b：版本历史三个动作。回滚成功后会话基线立即对齐，界面文档同步替换。 */
  const versionHistory = useMemo<VersionHistorySource | null>(() => {
    const target = saveTarget;
    const ops = target?.versions;
    if (target === undefined || ops === undefined) return null;
    return {
      list: (limit?: number) => ops.list(target.projectId, limit),
      currentVersion: () => saveRef.current?.version() ?? 0,
      rollback: async (targetVersion: number) => {
        const auto = saveRef.current;
        // expectedVersion 一律取会话基线：界面看到的状态与写库用的基线必须是同一个数。
        const expected = auto?.version() ?? 0;
        const res = await ops.restore(target.projectId, targetVersion, expected);
        if (!res.ok) return res;
        auto?.adopt(res.data);
        store.replace(res.data.doc);
        return { ok: true as const, data: { version: res.data.version } };
      },
    };
  }, [saveTarget, store]);

  /** CAN-01b：素材库两个动作，projectId 由宿主闭包固定，界面拿不到别的项目 */
  const assets = useMemo<AssetsSource | null>(() => {
    const target = saveTarget;
    const ops = target?.assets;
    if (target === undefined || ops === undefined) return null;
    return {
      list: () => ops.list(target.projectId),
      url: (assetId: string) => ops.publicUrl(assetId),
      thumbUrl: (assetId: string) => ops.thumbUrl(assetId),
      remove: (assetId: string) => ops.remove(assetId),
      // AST-02：上传。projectId 同样由闭包固定——界面不该有机会往别的项目里塞文件
      upload: (file: File) => ops.upload(file),
    };
  }, [saveTarget]);

  /** T36-c：分享令牌。版本号在**调用那一刻**从会话基线取，界面拿不到可缓存的旧值。 */
  const share = useMemo<ShareSource | null>(() => {
    const target = saveTarget;
    const ops = target?.share;
    if (target === undefined || ops === undefined) return null;
    return {
      currentVersion: () => saveRef.current?.version() ?? 0,
      create: async (draft) => {
        const docVersion = saveRef.current?.version() ?? 0;
        if (docVersion <= 0) {
          return {
            ok: false as const,
            error: { code: "VALIDATION" as const, message: "作品尚未保存到云端，无法生成分享链接" },
          };
        }
        // 两档的形状在这里一次补齐（`T61`）：
        // - 链接：到期 = 现在 + 7 天。取**调用这一刻**，与 docVersion 同时点；
        //   提前算好缓存会让"有效期"从更早的时刻开始数。
        // - 公开页：无 TTL，靠不可枚举的 slug 定位。slug 由 `crypto.getRandomValues` 现取，
        //   不复用、不缓存——一条公开页对应一次发布。
        const expiresAtMs = draft.kind === "link" ? shareExpiresAt(Date.now()) : null;
        const slug =
          draft.kind === "public"
            ? createShareSlug((length) => globalThis.crypto.getRandomValues(new Uint8Array(length)))
            : null;
        const res = await ops.create(target.projectId, {
          docVersion,
          expiresAtMs,
          kind: draft.kind,
          slug,
          downloadAllowed: draft.downloadAllowed,
        });
        if (!res.ok) return res;
        // 库里回来的形状必须与**请求**一致。缺列 / 旧函数 / 迁移没上时，插入可能"成功"但落到
        // 另一档（kind 走列默认值 'link'、slug 被丢掉），界面就会首发一条"看着成功、
        // 其实是另一种分享"的链接。这里不猜也不兜底：把不一致原样报到界面上，
        // 因为下一步动作完全取决于缺的是哪一列。
        if (res.data.kind !== draft.kind) {
          return {
            ok: false as const,
            error: {
              code: "VALIDATION" as const,
              message:
                `档位没落库：请求 ${draft.kind}，库里回 ${String(res.data.kind)}` +
                `（slug=${String(res.data.slug)}、download=${String(res.data.downloadAllowed)}）。` +
                "多半是本地库没跑 0009 迁移，或 PostgREST 的 schema 缓存没刷新",
            },
          };
        }
        if (draft.kind === "public" && res.data.slug === null) {
          return {
            ok: false as const,
            error: {
              code: "VALIDATION" as const,
              message: "公开页建出来了但库里没有 slug：地址无法拼出，已拒绝把它当成成功",
            },
          };
        }
        return {
          ok: true as const,
          data: {
            token: res.data.token,
            version: res.data.docVersion,
            expiresAtMs: res.data.expiresAtMs,
            kind: res.data.kind,
            slug: res.data.slug,
            downloadAllowed: res.data.downloadAllowed,
          },
        };
      },
      // 一项目一活令牌（部分唯一索引），所以这里不翻页：取最近几条，按 isShareTokenLive 挑。
      // 时钟由调用方给（Date.now()），不读库里的"当前时间"——本地栈的时区/时钟不该影响判定。
      live: async () => {
        const res = await ops.list(target.projectId, 5);
        if (!res.ok) return res;
        const row = res.data.find((record) => isShareTokenLive(record, Date.now()));
        return {
          ok: true as const,
          data:
            row === undefined
              ? null
              : {
                  token: row.token,
                  docVersion: row.docVersion,
                  expiresAtMs: row.expiresAtMs,
                  kind: row.kind,
                  slug: row.slug,
                  downloadAllowed: row.downloadAllowed,
                },
        };
      },
      revoke: async (token) => {
        const res = await ops.revoke(token);
        if (!res.ok) return res;
        return { ok: true as const, data: undefined };
      },
      /**
       * `P-08` 统计读口**必须显式转发**：这里是一个逐字段拼出来的对象，
       * 不是 `...ops`。上一版只在类型上加了这个字段、忘了在这里搬一次，
       * 结果顶栏永远拿不到 `share.stats`，「访问统计」入口一个都不出现
       * （照片里顶栏只有「撤回分享链接」，就是这个 bug）。
       */
      ...(ops.stats === undefined ? {} : { stats: ops.stats }),
    };
  }, [saveTarget]);

  /** T42-b：回收站三个动作。恢复与删除都只回传「成功与否」，界面不解析库行。 */
  const trash = useMemo<TrashSource | null>(() => {
    const target = saveTarget;
    const ops = target?.trash;
    if (target === undefined || ops === undefined) return null;
    return {
      list: async () => {
        const res = await ops.list();
        if (!res.ok) return res;
        return {
          ok: true as const,
          data: res.data.map((row) => ({
            projectId: row.id,
            name: row.name,
            deletedAtMs: row.deletedAtMs,
          })),
        };
      },
      restore: async (projectId: string) => {
        const res = await ops.restore(projectId);
        if (!res.ok) return res;
        return { ok: true as const, data: { restored: true as const } };
      },
      removeCurrent: async () => {
        const res = await ops.remove(target.projectId);
        if (!res.ok) return res;
        return { ok: true as const, data: { deletedAtMs: res.data.deletedAtMs } };
      },
    };
  }, [saveTarget]);

  /**
   * 选中一律过一遍 `expandGroupSelection`（E-08）：组员全进全出。
   *
   * 只扩张、不收缩——取消选中一个成员时整组一起退出（`selectToggle` 里先判断
   * "这一组是不是已经全在选里"），因为"半个组被选中"是最难解释的状态：
   * 用户会以为组坏了。取消单个成员的唯一入口是解散组。
   */
  const currentScene = useCallback((): Scene | undefined => {
    const latest = store.getDoc();
    return latest.scenes.find((item) => item.id === sceneIdRef.current) ?? latest.scenes[0];
  }, [store]);

  const select = useCallback(
    (id: string | null): void => {
      if (id === null) {
        setSelectedElementIds([]);
        return;
      }
      const scene = currentScene();
      setSelectedElementIds(scene === undefined ? [id] : expandGroupSelection(scene, [id]));
    },
    [currentScene],
  );

  const selectToggle = useCallback(
    (id: string): void => {
      const scene = currentScene();
      const targets = scene === undefined ? [id] : expandGroupSelection(scene, [id]);
      setSelectedElementIds((prev) => {
        // 整组已全在选里（或未成组的单选）→ 取消；否则补齐缺的成员
        if (targets.every((item) => prev.includes(item))) {
          return prev.filter((item) => !targets.includes(item));
        }
        return [...prev, ...targets.filter((item) => !prev.includes(item))];
      });
    },
    [currentScene],
  );

  const selectMany = useCallback(
    (ids: readonly string[]): void => {
      const scene = currentScene();
      setSelectedElementIds(scene === undefined ? ids.slice() : expandGroupSelection(scene, ids));
    },
    [currentScene],
  );

  const selectScene = useCallback((sceneId: string): void => {
    setSelectedSceneId(sceneId);
    setSelectedElementIds([]);
  }, []);

  /** 拖动播放头：先夹到作品区间，再按毫秒找场景；选中态走 selectScene 的同一条路 */
  const seekTo = useCallback(
    (ms: number): void => {
      const current = store.getDoc();
      const total = current.scenes.reduce((sum, item) => sum + item.duration, 0);
      const clamped = Math.max(0, Math.min(Math.round(ms), total));
      setPlayheadMs(clamped);
      let acc = 0;
      let target = current.scenes[0]?.id ?? "";
      for (const item of current.scenes) {
        if (clamped < acc + item.duration) {
          target = item.id;
          break;
        }
        acc += item.duration;
        target = item.id;
      }
      if (target !== "") selectScene(target);
    },
    [selectScene],
  );

  /** 唯一的写入站点：把多条改动折进一次 commit，未触及分支保持引用不变 */
  const applyChanges = useCallback(
    (elementId: string, changes: readonly FieldChange[], label: string): void => {
      const prev = store.getDoc();
      const sceneIndex = prev.scenes.findIndex((item) => item.id === sceneIdRef.current);
      if (sceneIndex < 0) return;
      const target = prev.scenes[sceneIndex];
      if (target === undefined) return;
      const index = target.elements.findIndex((element) => element.id === elementId);
      if (index < 0) return;

      const base = target.elements[index];
      if (base === undefined) return;
      // 值没有真的变就别落库（T26-c3）：拖回原位、缩放手柄点一下没动、旋转回原角度
      // 都会产出一条「值不变」的改动；commit 只认对象引用，白压一格历史会让 Cmd+Z 像失灵
      const unchanged = changes.every(([path, value]) => sameValue(getFieldValue(base, path), value));
      if (unchanged) return;
      let next: Element = base;
      for (const [path, value] of changes) {
        // setFieldValue 校验 path 是否在该元素 spec.fields 内，非法即抛错；
        // 它返回新对象并做结构共享，历史快照的前后引用因此稳定
        next = setFieldValue(next, path, value);
      }

      const elements = target.elements.slice();
      elements[index] = next;
      const scenes = prev.scenes.slice();
      scenes[sceneIndex] = { ...target, elements };
      store.commit({ doc: { ...prev, scenes }, label });
    },
    [store],
  );

  const patchField = useCallback(
    (elementId: string, path: string, value: unknown): void => {
      applyChanges(elementId, [[path, value]], `set ${path}`);
    },
    [applyChanges],
  );

  const patchFields = useCallback(
    (elementId: string, changes: readonly FieldChange[]): void => {
      applyChanges(elementId, changes, "drag");
    },
    [applyChanges],
  );

  /**
   * 整份替换（`P-07` 导入工程）：走 `commit` 而不是 `replace`。
   *
   * `replace` 会清空 redo 但不入栈，导入就成了不可撤销的操作；而导入恰恰是最需要
   * 撤销的一个动作（选错文件 = 整份作品被换掉）。历史栈存 doc 引用快照，
   * 导入来的新 doc 本来就是新对象，不会与旧快照共享结构。
   */
  const replaceDoc = useCallback(
    (next: Doc, label: string): void => {
      store.commit({ doc: next, label });
    },
    [store],
  );

  const undo = useCallback((): void => {
    store.undo();
  }, [store]);

  const redo = useCallback((): void => {
    store.redo();
  }, [store]);

  /** 命令链：全部成功才落一次 commit（元素 trim-start 会产出两条命令） */
  const applyDocCommands = useCallback(
    (commands: readonly DocCommand[], label: string): boolean => {
      let next = store.getDoc();
      const from = next;
      for (let index = 0; index < commands.length; index += 1) {
        const command = commands[index]!;
        const result = applyCommand(next, command);
        if (!result.ok) {
          // 失败要能回答三个问题：哪批、第几条、哪个元素——否则只能靠在 UI 上看"没变化"猜
          setCommandError({
            label,
            message: result.error.message,
            kind: result.error.kind,
            commandKind: command.kind,
            elementId: "elementId" in command ? command.elementId : null,
            commandIndex: index,
            commandCount: commands.length,
          });
          return false;
        }
        next = result.doc;
      }
      if (next === from) {
        setCommandError(null);
        return true;
      }
      // `T-06` 自动时长收尾：本批命令全部落地后，给 `durationMode: "auto"` 的场景
      // 补一条 `scene.trim`。放在这里而不是每条命令内部，是因为"最晚退场"是整幕
      // 的结果——一次删三个元素，中间态算出的时长没有意义。
      // 走同一个 `applyCommand`、同一条 commit：撤销一次，内容与时长一起回来。
      for (const follow of planAutoDurations(next)) {
        const result = applyCommand(next, follow);
        if (!result.ok) {
          setCommandError({
            label,
            message: result.error.message,
            kind: result.error.kind,
            commandKind: follow.kind,
            elementId: null,
            commandIndex: null,
            commandCount: commands.length,
          });
          return false;
        }
        next = result.doc;
      }
      setCommandError(null);
      store.commit({ doc: next, label });
      return true;
    },
    [store],
  );

  // 全局快捷键：doc 是唯一真源，受控输入框的原生 undo 无意义，一律拦下走历史栈
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.altKey || !(event.metaKey || event.ctrlKey)) return;
      if (event.key !== "z" && event.key !== "Z") return;
      event.preventDefault();
      if (event.shiftKey) store.redo();
      else store.undo();
    };
    window.addEventListener("keydown", onKeyDown);
    return (): void => window.removeEventListener("keydown", onKeyDown);
  }, [store]);

  const dismissCommandError = useCallback((): void => {
    setCommandError(null);
  }, []);

  const reportCommandError = useCallback((label: string, message: string): void => {
    setCommandError({
      label,
      message,
      kind: "VALIDATION",
      commandKind: null,
      elementId: null,
      commandIndex: null,
      commandCount: null,
    });
  }, []);

  // 画布尺寸供微移换算用（1px = 1/宽 或 1/高）；单独取变量是为了依赖数组能只盯两个数字
  const canvasW = doc.canvas.width;
  const canvasH = doc.canvas.height;

  /**
   * 键盘意图落地（`KEY-01`）：删除 / 复制 / 方向键微移。
   *
   * 与上面那个撤销重做 effect 分开，是因为**职责不同**：那条只管历史栈，
   * 这条要把意图翻成命令。合成一个 effect 会让"z 键该不该拦截"和"删除要不要先过锁
   * 校验"混在同一段分支里，谁都不好改。
   *
   * 三条实现要点：
   * - 一律走 `planElementRemoveMany` / `planElementDuplicateMany`，即使只选了一个——
   *   两套分支意味着"单选删除"与"多选删除"的锁定判据可能漂移，用户会看到
   *   单选能删、多选不能的怪事；
   * - 拒绝原因走 `reportCommandError`（复用左下的提示条），不静默；
   * - 微移的钳制在画布内（`0 … 1 - width`），与拖动同一套边界，不产生画布外的坐标。
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const intent = shortcutIntent(event, isEditableTarget(event.target));
      if (intent === null) return;
      if (selectedElementIds.length === 0) return;
      event.preventDefault();

      if (intent.kind === "delete") {
        const plan = planElementRemoveMany({
          sceneId: scene.id,
          elements: scene.elements,
          elementIds: selectedElementIds,
        });
        if (!plan.ok) {
          reportCommandError("删除选中元素", plan.reason);
          return;
        }
        // 名册先修剪再删元素：`element.remove` 之后场景里还挂着指向已删元素的组
        // 会被 schema 判非法，整批命令会在中途失败。顺序是硬要求。
        const prune = planGroupPrune({ scene, removedElementIds: selectedElementIds });
        const commands = prune === null ? plan.commands : [prune, ...plan.commands];
        if (applyDocCommands(commands, "element.remove")) select(null);
        return;
      }

      if (intent.kind === "duplicate") {
        let cursor = 0;
        const plan = planElementDuplicateMany({
          elements: scene.elements,
          elementIds: selectedElementIds,
          nextId: (source) => {
            cursor += 1;
            return uniqueElementId(scene, `${source.type}-copy-${String(cursor)}`);
          },
        });
        if (!plan.ok) {
          reportCommandError("复制选中元素", plan.reason);
          return;
        }
        const commands = plan.elements.map((element) => ({
          kind: "element.add" as const,
          sceneId: scene.id,
          element,
        }));
        if (applyDocCommands(commands, "element.add")) {
          selectMany(plan.elements.map((element) => element.id));
        }
        return;
      }

      // 微移：相对坐标里的 1px = 1/canvasW（宽基准）与 1/canvasH（高基准）
      const dx = intent.dx / canvasW;
      const dy = intent.dy / canvasH;
      const commands: DocCommand[] = [];
      for (const element of selectedElements) {
        const { x, y, width, height } = element.transform;
        const nx = Math.min(Math.max(x + dx, 0), Math.max(0, 1 - width));
        const ny = Math.min(Math.max(y + dy, 0), Math.max(0, 1 - height));
        if (nx === x && ny === y) continue;
        commands.push({
          kind: "element.transform",
          sceneId: scene.id,
          elementId: element.id,
          transform: { x: nx, y: ny, w: width, h: height },
        });
      }
      if (commands.length === 0) return;
      applyDocCommands(commands, "nudge");
    };
    window.addEventListener("keydown", onKeyDown);
    return (): void => window.removeEventListener("keydown", onKeyDown);
  }, [
    applyDocCommands,
    canvasH,
    canvasW,
    reportCommandError,
    scene,
    select,
    selectMany,
    selectedElementIds,
    selectedElements,
  ]);

  const startCrop = useCallback((elementId: string): void => {
    setCropElementId(elementId);
  }, []);

  const endCrop = useCallback((): void => {
    setCropElementId(null);
  }, []);

  const selectKeyframe = useCallback((target: KeyframeSelection | null): void => {
    setSelectedKeyframe(target);
  }, []);

  const selectAudio = useCallback(
    (target: { readonly sceneId: string; readonly audioId: string } | null): void => {
      setSelectedAudio(target);
    },
    [],
  );

  const value = useMemo<EditorContextValue>(
    () => ({
      doc,
      scene,
      selectedSceneId,
      playheadMs,
      seekTo,
      selectScene,
      canvas: doc.canvas,
      selectedElementId,
      selectedElementIds,
      selectedElement,
      selectedElements,
      select,
      selectToggle,
      selectMany,
      cropElementId,
      startCrop,
      endCrop,
      selectedKeyframe,
      selectKeyframe,
      selectedAudioId: selectedAudio === null ? null : selectedAudio.audioId,
      selectAudio,
      saveStatus,
      saveConflict,
      saveDraftOffer,
      acceptServerDoc,
      restoreDraft,
      discardDraft,
      patchField,
      patchFields,
      undo,
      redo,
      replaceDoc,
      canUndo: depth.undo > 0,
      canRedo: depth.redo > 0,
      applyDocCommands,
      commandError,
      dismissCommandError,
      reportCommandError,
      versionHistory,
      trash,
      share,
      assets,
    }),
    [
      doc,
      scene,
      selectedSceneId,
      selectScene,
      selectedElementId,
      selectedElementIds,
      selectedElement,
      selectedElements,
      select,
      selectToggle,
      selectMany,
      cropElementId,
      startCrop,
      endCrop,
      selectedKeyframe,
      selectKeyframe,
      selectedAudio,
      selectAudio,
      saveStatus,
      saveConflict,
      saveDraftOffer,
      acceptServerDoc,
      restoreDraft,
      discardDraft,
      patchField,
      patchFields,
      undo,
      redo,
      depth.undo,
      depth.redo,
      applyDocCommands,
      commandError,
      dismissCommandError,
      reportCommandError,
      versionHistory,
      trash,
      share,
      assets,
    ],
  );

  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}

function firstSceneIdOf(doc: Doc): string {
  return initialSceneOf(doc).id;
}

/** 按 id 取场景；id 失效时回退首场景（画布不允许读 undefined） */
function sceneOf(doc: Doc, sceneId: string): Scene {
  return doc.scenes.find((item) => item.id === sceneId) ?? initialSceneOf(doc);
}

function initialSceneOf(doc: Doc): Scene {
  const scene = doc.scenes[CANVAS_SCENE_INDEX];
  if (scene === undefined) {
    throw new Error("文档至少包含一条场景（DocSchema 已保证 scenes.min(1)）");
  }
  return scene;
}

export function useEditor(): EditorContextValue {
  const value = useContext(EditorContext);
  if (value === null) {
    throw new Error("useEditor 必须在 <EditorProvider> 内使用");
  }
  return value;
}

/** T33-c 2a 保存会话注入点：有才启用 autosave，无则 saveStatus 恒为 null */
export interface EditorProviderProps {
  readonly saveTarget?: SaveTarget | undefined;
}
