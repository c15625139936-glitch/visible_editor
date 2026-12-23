/**
 * 编辑器五区外壳（T30，M1 起改成剪映式比例）。
 *
 * CSS Grid 摆五区：顶栏整行、左中右三列、底栏整行。
 * `minmax(0,1fr)` 不是风格选择——写 `1fr` 时子元素 `min-width:auto` 会让中区
 * 撑破容器，1280 宽下横向溢出（A1 最常见的翻车点），中区与右栏都靠这条兜住。
 *
 * 尺寸取舍（对标剪映）：
 * - 左 200（原 220）：场景列表每条只有"序号 + 时长 + 三个小按钮"，200 够，省下的给预览。
 * - 右 320（原 300）：右栏从"一条长滚动"改成 tab 后每组字段更少，但一行里要摆
 *   两个按钮 + 数字输入，300 会把输入框压到 60px 以下，320 是能放下"标签 + 滑块 + 数字"的最小值。
 * - 底 240（原 160）：160 只够放两条轨，剪映式时间轴至少要"尺规 + 3~4 条轨"才看得清节奏。
 *   代价是预览高度少了 80px，但预览是自适应的（CanvasArea 按容器算比例），不会溢出。
 */
import type { CSSProperties, ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";
import type { Doc } from "@repo/schema";
import type { AutosaveState } from "@repo/data";
import { TRASH_RETENTION_MS } from "@repo/data";
import type { SaveTarget } from "./save-session.ts";
import { EditorProvider, useEditor } from "./app-provider.tsx";
import type { TrashListingItem } from "./app-provider.tsx";
import { INITIAL_DOC } from "./fixture.ts";
import type { DocSource, DocSourceReason } from "./doc-source.ts";
import { describeDocSource } from "./doc-source-notice.ts";
import { projectStateOf } from "./project-state.ts";
import { readViewPref, storeViewPref, toggleViewPref, type ViewPref } from "./view-pref.ts";
import type { NoticeTone } from "./doc-source-notice.ts";
import {
  TemplateGallery,
  TrashPanel,
  VersionHistory,
  newDocFromTemplate,
} from "@repo/editor-ui";
import { planTemplateInsert } from "./template-insert.ts";
import type { TemplateId, TrashPanelItem, VersionHistoryItem } from "@repo/editor-ui";
import { TopBar } from "./TopBar.tsx";
import { SceneList } from "./SceneList.tsx";
import { CanvasArea } from "./CanvasArea.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { AssetsHost } from "./AssetsPanel.tsx";
import { TimelineBar } from "./TimelineBar.tsx";

const SHELL_STYLE: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "200px minmax(0, 1fr) 320px",
  gridTemplateRows: "48px minmax(0, 1fr) 240px",
  width: "100%",
  height: "100vh",
  boxSizing: "border-box",
};

/** 顶栏横跨整行 */
const TOP_STYLE: CSSProperties = { gridColumn: "1 / -1", gridRow: "1", minWidth: 0 };
/** 底栏横跨整行 */
const BOTTOM_STYLE: CSSProperties = { gridColumn: "1 / -1", gridRow: "3", minWidth: 0 };
/** 中区（画布）：唯一的弹性列，minWidth:0 配合 minmax(0,1fr) 防溢出 */
const CENTER_STYLE: CSSProperties = { gridRow: "2", gridColumn: "2", minWidth: 0, minHeight: 0 };

export interface AppProps {
  readonly initialDoc?: Doc;
  readonly docSource?: DocSource;
  readonly docReason?: string;
  /** T33-c 2a 保存会话；缺省表示只读（不启用 autosave） */
  readonly saveTarget?: SaveTarget | undefined;
}

const NOTICE_STYLE: CSSProperties = {
  position: "fixed",
  left: "50%",
  bottom: 256,
  transform: "translateX(-50%)",
  display: "flex",
  gap: 8,
  alignItems: "center",
  maxWidth: 720,
  padding: "8px 12px",
  borderRadius: "var(--radius-sm)",
  backgroundColor: "var(--color-danger, #b42318)",
  color: "var(--color-danger-contrast)",
  fontSize: "var(--font-size-sm)",
  zIndex: 20,
};

/** 命令失败的可见出口：命令层返回 VALIDATION / NOT_FOUND 时，用户至少能看到为什么没生效 */
export function CommandErrorNotice(): ReactNode {
  const { commandError, dismissCommandError } = useEditor();
  if (commandError === null) return null;
  const position =
    commandError.commandCount !== null && commandError.commandCount > 1
      ? `第 ${(commandError.commandIndex ?? 0) + 1}/${commandError.commandCount} 条`
      : null;
  const where = [position, commandError.commandKind, commandError.elementId]
    .filter((part): part is string => part !== null)
    .join(" · ");
  return (
    <div
      data-role="command-error"
      data-error-kind={commandError.kind}
      data-error-command={commandError.commandKind ?? undefined}
      data-error-element-id={commandError.elementId ?? undefined}
      data-error-index={commandError.commandIndex ?? undefined}
      data-error-count={commandError.commandCount ?? undefined}
      style={NOTICE_STYLE}
    >
      <span data-role="command-error-message" style={{ flex: "1 1 auto", minWidth: 0 }}>
        {`${commandError.label} 未生效${where === "" ? "" : "（" + where + "）"}：${commandError.message}`}
      </span>
      <button
        type="button"
        data-role="command-error-dismiss"
        onClick={dismissCommandError}
        style={{
          border: "none",
          background: "transparent",
          color: "var(--color-danger-contrast)",
          cursor: "pointer",
          fontSize: "var(--font-size-sm)",
        }}
      >
        ×
      </button>
    </div>
  );
}

const SOURCE_BADGE_STYLE: CSSProperties = {
  position: "fixed",
  right: 8,
  bottom: 8,
  maxWidth: 320,
  display: "grid",
  gap: 2,
  padding: "6px 8px",
  borderRadius: 6,
  fontSize: 12,
  lineHeight: 1.5,
  background: "var(--color-bg-raised)",
  border: "var(--border-width) solid var(--color-border)",
  boxShadow: "0 1px 4px rgba(0, 0, 0, 0.24)",
  zIndex: 10,
  textAlign: "left",
};

const SOURCE_TONE_STYLE: Record<NoticeTone, CSSProperties> = {
  info: { border: "1px solid var(--color-border-strong)" },
  warn: { border: "1px solid var(--color-warning)" },
  error: { border: "1px solid var(--color-danger)" },
};

export interface DocSourceBadgeProps {
  readonly source: DocSource;
  readonly reason: DocSourceReason;
}

/**
 * T44-b 文档来源提示：一句话说明当前文档从哪来，失败时给动作指引。
 * 末行保留原始 code —— e2e/smoke.spec.ts 断言的就是这一行。
 */
export function DocSourceBadge(props: DocSourceBadgeProps): ReactNode {
  const notice = describeDocSource(props.source, props.reason, navigator.onLine !== false);
  return (
    <div
      data-role="doc-source"
      data-source={props.source}
      data-reason={props.reason}
      data-tone={notice.tone}
      style={{ ...SOURCE_BADGE_STYLE, ...SOURCE_TONE_STYLE[notice.tone] }}
    >
      <span data-role="doc-source-title" style={{ fontWeight: 600 }}>
        {notice.title}
      </span>
      <span data-role="doc-source-detail">{notice.detail}</span>
      <span data-role="doc-source-code" style={{ opacity: 0.55, fontVariantNumeric: "tabular-nums" }}>
        {`doc-source=${props.source} reason=${props.reason}`}
      </span>
    </div>
  );
}

const SAVE_BADGE_STYLE: CSSProperties = {
  position: "fixed",
  right: 8,
  bottom: 64,
  display: "flex",
  gap: 6,
  alignItems: "center",
  padding: "4px 8px",
  borderRadius: 6,
  fontSize: 12,
  background: "var(--color-bg-raised)",
  border: "var(--border-width) solid var(--color-border)",
  boxShadow: "0 1px 4px rgba(0, 0, 0, 0.24)",
  zIndex: 10,
};

const SAVE_TEXT: Record<AutosaveState, string> = {
  idle: "无未保存改动",
  pending: "待保存…",
  saving: "保存中…",
  saved: "已保存",
  conflict: "版本冲突，改动未提交",
  offline: "离线，稍后重试",
};

const SAVE_TONE: Record<AutosaveState, string> = {
  idle: "var(--color-text-muted)",
  pending: "var(--color-warning)",
  saving: "var(--color-warning)",
  saved: "var(--color-success)",
  conflict: "var(--color-danger)",
  offline: "var(--color-warning)",
};

const BADGE_BUTTON_STYLE: CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: 4,
  background: "var(--color-bg-raised)",
  padding: "2px 6px",
  fontSize: 11,
  cursor: "pointer",
};

/**
 * T33-c 2a/2b 保存状态徽标：状态一律取会话的 `status()`，UI 不自己推断。
 * 冲突时只给「用服务器版本」；草稿只在不冲突时给「恢复 / 丢弃」——
 * 冲突态下恢复草稿会被 `flush` 拒（引擎 D3 停手），给了按钮也点不出结果。
 */
export function SaveStatusBadge(): ReactNode {
  const { saveStatus, saveConflict, saveDraftOffer, acceptServerDoc, restoreDraft, discardDraft } =
    useEditor();
  if (saveStatus === null) return null;
  const showDraft =
    saveDraftOffer !== null &&
    (saveStatus.state === "idle" || saveStatus.state === "pending" || saveStatus.state === "offline");
  return (
    <div data-role="save-status" data-state={saveStatus.state} style={SAVE_BADGE_STYLE}>
      <span
        data-role="save-status-text"
        style={{ color: SAVE_TONE[saveStatus.state], fontWeight: 600 }}
      >
        {saveConflict === null
          ? SAVE_TEXT[saveStatus.state]
          : `版本冲突（服务器 v${String(saveConflict.version)}）`}
      </span>
      {saveConflict !== null ? (
        <button
          type="button"
          data-role="save-accept-server"
          onClick={acceptServerDoc}
          style={BADGE_BUTTON_STYLE}
        >
          用服务器版本
        </button>
      ) : null}
      {showDraft ? (
        <button
          type="button"
          data-role="save-restore-draft"
          onClick={restoreDraft}
          style={BADGE_BUTTON_STYLE}
        >
          恢复草稿
        </button>
      ) : null}
      {showDraft ? (
        <button
          type="button"
          data-role="save-discard-draft"
          onClick={discardDraft}
          style={BADGE_BUTTON_STYLE}
        >
          丢弃
        </button>
      ) : null}
    </div>
  );
}

interface VersionHistoryHostProps {
  readonly onClose: () => void;
}

/**
 * T41-b 历史面板的宿主壳：`useEditor` 只能在 Provider 内调，回滚要动会话基线。
 * 面板本身不联网（editor-ui 保持 Node 可测），所有 I/O 都在这里。
 */
function VersionHistoryHost(props: VersionHistoryHostProps): ReactNode {
  const { versionHistory } = useEditor();
  const [items, setItems] = useState<readonly VersionHistoryItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currentVersion = versionHistory?.currentVersion() ?? 0;

  const load = useCallback(async (): Promise<void> => {
    if (versionHistory === null) return;
    const res = await versionHistory.list(50);
    if (res.ok) setItems(res.data);
    else setError(res.error.message);
  }, [versionHistory]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRollback = useCallback(
    (version: number): void => {
      if (versionHistory === null) return;
      setBusy(true);
      setError(null);
      void versionHistory.rollback(version).then((res) => {
        setBusy(false);
        if (!res.ok) {
          // 冲突文案要指路：用户下一步该去处理保存徽标上的冲突，而不是反复点回滚。
          setError(
            res.error.code === "CONFLICT" ? "文档已被其他会话修改，请先处理保存冲突" : res.error.message,
          );
          return;
        }
        void load(); // 回滚本身也是一次写入：刷新后新版本作为"当前"出现在最上面
      });
    },
    [versionHistory, load],
  );

  if (versionHistory === null) return null;
  return (
    <VersionHistory
      items={items ?? []}
      currentVersion={currentVersion}
      busy={busy || items === null}
      error={error}
      onRollback={handleRollback}
      onClose={props.onClose}
    />
  );
}

interface TrashHostProps {
  readonly onClose: () => void;
}

/**
 * T42-b 回收站宿主：`editor-ui` 的面板不联网（保持 Node 可测），列表与恢复都在这里。
 * `nowMs` 每次渲染传一次——「还剩几天」是文案，不该由组件自己去读墙钟。
 */
function TrashHost(props: TrashHostProps): ReactNode {
  const { trash } = useEditor();
  const [items, setItems] = useState<readonly TrashListingItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    if (trash === null) return;
    const res = await trash.list();
    if (res.ok) setItems(res.data);
    else setError(res.error.message);
  }, [trash]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRestore = useCallback(
    (projectId: string): void => {
      if (trash === null) return;
      setBusy(true);
      setError(null);
      void trash.restore(projectId).then((res) => {
        setBusy(false);
        if (!res.ok) {
          setError(res.error.message);
          return;
        }
        void load(); // 恢复后这一项该消失：重新拉清单，不在本地删行（界面不猜库状态）
      });
    },
    [trash, load],
  );

  if (trash === null) return null;
  return (
    <TrashPanel
      items={items ?? []}
      nowMs={Date.now()}
      retentionMs={TRASH_RETENTION_MS}
      busy={busy || items === null}
      error={error}
      onRestore={handleRestore}
      onClose={props.onClose}
    />
  );
}

interface TemplateGalleryHostProps {
  readonly onClose: () => void;
  readonly onPick: (id: TemplateId) => void;
}

/**
 * 画廊的宿主壳：`useEditor` 只能在 Provider 内调，而插入模板要 `applyDocCommands`
 * （N 条 scene.add 一次 commit = 一次 undo）。
 */
function TemplateGalleryHost(props: TemplateGalleryHostProps): ReactNode {
  const { doc, applyDocCommands } = useEditor();
  const { onClose, onPick } = props;
  const handleInsert = useCallback(
    (id: TemplateId): void => {
      const plans = planTemplateInsert(doc, id);
      if (plans.length === 0) return;
      if (!applyDocCommands(plans, `insert template ${id}`)) return;
      onClose();
    },
    [applyDocCommands, doc, onClose],
  );
  return <TemplateGallery onPick={onPick} onInsert={handleInsert} onClose={onClose} />;
}

export function App(props: AppProps): ReactNode {
  // 新建作品（T43-b）：activeDoc 是「当前作品」的唯一来源。换模板 = 换 activeDoc，
  // provider 既有的 `store.getDoc() !== initialDoc → store.reset` 会清空双栈，
  // 「新建后 Cmd+Z 撤不掉模板」这条判据就落在这里，不需要另开一条写入路。
  const [activeDoc, setActiveDoc] = useState<Doc>(props.initialDoc ?? INITIAL_DOC);
  const [source, setSource] = useState<DocSource>(props.docSource ?? "fixture");
  const [reason, setReason] = useState<DocSourceReason>(
    (props.docReason ?? "none") as DocSourceReason,
  );
  const [saveTarget, setSaveTarget] = useState<SaveTarget | undefined>(props.saveTarget);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [assetsOpen, setAssetsOpen] = useState(false);
  /** 第一次点只改文案，再点一次才真的删：apps/editor 没有 confirm 组件，确认态就地做 */
  const [trashConfirm, setTrashConfirm] = useState(false);
  /**
   * T48c：视图偏好由 App 持有，因为**两个消费者在不同分区**——
   * 顶栏画开关、画布用它决定画不画网格与吸不吸。放 TopBar 内部会让画布读不到。
   */
  const [viewPref, setViewPref] = useState<ViewPref>(() => readViewPref(window.localStorage));
  const togglePref = useCallback((key: keyof ViewPref) => {
    setViewPref((current) => storeViewPref(window.localStorage, toggleViewPref(current, key)));
  }, []);
  /**
   * T47：地址里有没有一个非空的 project 参数。
   * `?project=`（空串）与"没有这个参数"等价——`readProjectId` 两种情况都退回 "demo"，
   * 所以这里也按"没有"算，否则状态会与 `no-project-param` 的判定对不上。
   */
  const [hasProjectParam] = useState<boolean>(() => {
    const value = new URLSearchParams(window.location.search).get("project");
    return value !== null && value !== "";
  });

  const pickTemplate = useCallback((id: TemplateId): void => {
    setActiveDoc(newDocFromTemplate(id));
    setSource("template");
    setReason("none");
    // 新作品没绑定云端项目（85 §10-2）：关掉保存链路。effect 清理顺序保证
    // autosave 的 flushToDraft 发生在 reset 之前 → 旧作品留成草稿，模板内容不会被推上去。
    setSaveTarget(undefined);
    setGalleryOpen(false);
  }, []);

  /**
   * 「移到回收站」走 `saveTarget.trash` 而不走 context：宿主就是 provider 的父级，
   * 删完必须立刻把 activeDoc / saveTarget 归零，否则会话还指着已删的项目。
   * 删掉后停在空作品态（与「新建作品」同一条路），并直接把回收站打开——
   * 用户能立刻看到自己刚删的那一项，这就是 PRJ-05 的界面证据。
   */
  const handleMoveToTrash = useCallback((): void => {
    const ops = saveTarget?.trash;
    if (saveTarget === undefined || ops === undefined) return;
    if (!trashConfirm) {
      setTrashConfirm(true);
      return;
    }
    setTrashConfirm(false);
    void ops.remove(saveTarget.projectId).then((res) => {
      if (!res.ok) return;
      setSaveTarget(undefined);
      setActiveDoc(INITIAL_DOC);
      setSource("fixture");
      setReason("none");
      setTrashOpen(true);
    });
  }, [saveTarget, trashConfirm]);

  return (
    <EditorProvider initialDoc={activeDoc} saveTarget={saveTarget}>
      <div data-role="editor-shell" style={SHELL_STYLE}>
        <CommandErrorNotice />
        <div style={TOP_STYLE}>
          <TopBar
            projectState={projectStateOf({ source, reason, hasProjectParam })}
            onNew={() => {
              setGalleryOpen(true);
            }}
            onHistory={() => {
              setHistoryOpen(true);
            }}
            onAssets={() => {
              setAssetsOpen(true);
            }}
            onTrash={() => {
              setTrashConfirm(false);
              setTrashOpen(true);
            }}
            onMoveToTrash={handleMoveToTrash}
            moveToTrashLabel={trashConfirm ? "确认移到回收站" : undefined}
            showGrid={viewPref.grid}
            snapEnabled={viewPref.snap}
            onToggleGrid={() => {
              togglePref("grid");
            }}
            onToggleSnap={() => {
              togglePref("snap");
            }}
          />
        </div>
        <div style={{ gridRow: "2", gridColumn: "1", minWidth: 0, minHeight: 0 }}>
          <SceneList />
        </div>
        <div style={CENTER_STYLE}>
          <CanvasArea showGrid={viewPref.grid} snapEnabled={viewPref.snap} />
        </div>
        <div style={{ gridRow: "2", gridColumn: "3", minWidth: 0, minHeight: 0 }}>
          <InspectorPanel />
        </div>
        <div style={BOTTOM_STYLE}>
          <TimelineBar />
        </div>
        <DocSourceBadge source={source} reason={reason} />
        <SaveStatusBadge />
        {galleryOpen ? (
          <TemplateGalleryHost
            onPick={pickTemplate}
            onClose={() => {
              setGalleryOpen(false);
            }}
          />
        ) : null}
        {historyOpen ? (
          <VersionHistoryHost
            onClose={() => {
              setHistoryOpen(false);
            }}
          />
        ) : null}
        {trashOpen ? (
          <TrashHost
            onClose={() => {
              setTrashConfirm(false);
              setTrashOpen(false);
            }}
          />
        ) : null}
        {assetsOpen ? (
          <AssetsHost
            onClose={() => {
              setAssetsOpen(false);
            }}
          />
        ) : null}
      </div>
    </EditorProvider>
  );
}
