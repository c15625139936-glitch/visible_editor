/**
 * 顶栏（T30 五区之一）。
 *
 * 只做静态展示：作品名、当前场景名、保存状态占位。
 * 明确不做：接 T24 自动保存、显示假的"已保存 HH:MM"——保存链路还没开工，
 * 这里出现任何"看起来已保存"的信息都是骗人。
 */
import { useEffect, useMemo, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { applyTheme, readTheme, themeNames, type ThemeName } from "@repo/ui";
import { useEditor } from "./app-provider.tsx";
import { readStoredTheme, storeTheme } from "./theme-pref.ts";
import { encodeDocToUrlParam } from "./share-link.ts";
import {
  SHARE_REVOKED_NOTE,
  liveTokenNote,
  localPreviewUrl,
  shareBlocker,
  shareButtonLabel,
  shareModeOf,
  shareUrl,
} from "./share-flow.ts";
import type { DocCommand, LayerOp } from "@repo/editor-core";
import { filterUnchanged, planAlign, type AlignAction } from "./align-actions.ts";
import { LAYER_ACTIONS, layerCommands } from "./layer-commands.ts";
import { CANVAS_LOCK_REASON, canvasAspectLabel, canvasSizeLabel } from "./canvas-info.ts";

const BAR_STYLE: CSSProperties = {
  position: "relative",
  display: "flex",
  alignItems: "center",
  gap: "var(--space-4)",
  height: "100%",
  padding: "0 var(--space-4)",
  borderBottom: "var(--border-width) solid var(--color-border)",
  backgroundColor: "var(--color-bg-surface)",
  fontFamily: "var(--font-family-ui)",
  fontSize: "var(--font-size-sm)",
};

const TITLE_STYLE: CSSProperties = {
  fontWeight: "var(--font-weight-medium)",
  color: "var(--color-text)",
};

const MUTED_STYLE: CSSProperties = {
  color: "var(--color-text-muted)",
};

const SPACER_STYLE: CSSProperties = { marginLeft: "auto" };

/** 播放页地址：一期两个端口分开跑（editor 5173 / player 5174），部署时改环境变量 */
const PLAYER_BASE = "http://localhost:5174";

/** 对齐 / 分布按钮：min = 最少选中数（对齐 2、分布 3） */
const ALIGN_ACTIONS: readonly { action: AlignAction; label: string; min: number }[] = [
  { action: "left", label: "左", min: 2 },
  { action: "hcenter", label: "水平中", min: 2 },
  { action: "right", label: "右", min: 2 },
  { action: "top", label: "上", min: 2 },
  { action: "vcenter", label: "垂直中", min: 2 },
  { action: "bottom", label: "下", min: 2 },
  { action: "distribute-x", label: "横分布", min: 3 },
  { action: "distribute-y", label: "竖分布", min: 3 },
];

const ALIGN_GROUP_STYLE: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "4px",
};

const ALIGN_BUTTON_STYLE: CSSProperties = {
  padding: "2px 6px",
  border: "var(--border-width) solid var(--color-border)",
  borderRadius: "4px",
  backgroundColor: "transparent",
  font: "inherit",
};

export interface TopBarProps {
  /** 顶栏「新建」：打开模板面板由宿主负责，顶栏不认识模板数据（T43-b） */
  readonly onNew?: (() => void) | undefined;
  /** 顶栏「历史」：打开版本历史面板；是否显示按钮由 context 的 versionHistory 决定（T41-b） */
  readonly onHistory?: (() => void) | undefined;
  /** 顶栏「素材库」：打开素材库抽屉；是否显示由 context 的 assets 决定（CAN-01b） */
  readonly onAssets?: (() => void) | undefined;
  /** 顶栏「回收站」：打开回收站面板；是否显示由 context 的 trash 决定（T42-b） */
  readonly onTrash?: (() => void) | undefined;
  /** 顶栏「移到回收站」：把**当前项目**软删。二次确认的文案由宿主给（t42b） */
  readonly onMoveToTrash?: (() => void) | undefined;
  /** 第一次点击后按钮改成这句，制造「再点一次才生效」的确认语义 */
  readonly moveToTrashLabel?: string | undefined;
}

export function TopBar(props: TopBarProps): ReactNode {
  const {
    doc,
    scene,
    canvas,
    selectedElements,
    applyDocCommands,
    versionHistory,
    trash,
    share,
    assets,
    saveStatus,
  } = useEditor();
  const [copied, setCopied] = useState(false);
  const [sharing, setSharing] = useState(false);
  /** 分享这条线的即时反馈：阻断原因 / 失败原文 / 成功后的版本号，都落在这里 */
  const [shareNote, setShareNote] = useState<string | null>(null);
  /** 当前生效的那一条令牌（T36-e）。它决定按钮是「生成」还是「撤回」 */
  const [liveToken, setLiveToken] = useState<{ token: string; docVersion: number } | null>(null);
  const [revoking, setRevoking] = useState(false);
  // 主题是「界面偏好」不是「作品数据」：只落 localStorage，不进 doc、不进撤销栈
  const [theme, setTheme] = useState<ThemeName>(() => readStoredTheme(window.localStorage));
  /** 画布尺寸的气泡：默认收起，点一下展开理由（不靠 hover 提示，触屏上 title 根本出不来） */
  const [canvasNote, setCanvasNote] = useState(false);

  const handleTheme = (value: string): void => {
    const next = readTheme(value);
    applyTheme(next);
    storeTheme(window.localStorage, next);
    setTheme(next);
  };


  /**
   * 剪贴板：jsdom / 无权限环境里 `navigator.clipboard` 可能整个不存在，
   * 直接调 `.writeText` 会同步抛 TypeError，所以先查再调，兜底一律走 prompt。
   */
  const copyText = (text: string): void => {
    const clipboard = navigator.clipboard as Clipboard | undefined;
    if (clipboard === undefined) {
      window.prompt("复制这个链接，粘到播放页：", text);
      return;
    }
    void clipboard.writeText(text).then(
      () => {
        setCopied(true);
        window.setTimeout(() => {
          setCopied(false);
        }, 2000);
      },
      () => {
        window.prompt("复制这个链接，粘到播放页：", text);
      },
    );
  };

  /**
   * 进页面（以及拿到 share 之后）先问一次「现在有没有生效令牌」（T36-e）。
   *
   * 这一问不是为了"显示得好看"：按钮到底是「生成」还是「撤回」，只能由库里的真实状态决定。
   * 内存里记一份会漂——另一个标签页生成/撤回、令牌过期、项目被回收，本地那份都不知道。
   */
  useEffect(() => {
    if (share === null) return;
    let cancelled = false;
    void share.live().then((result) => {
      if (cancelled || !result.ok) return;
      setLiveToken(result.data);
      if (result.data !== null) setShareNote(liveTokenNote(result.data.token, result.data.docVersion));
    });
    return () => {
      cancelled = true;
    };
  }, [share]);

  /**
   * 本地预览链接：整份 doc 进 URL。**不可撤回、不可分享**，而且 doc 一大就撞
   * Node dev server 的请求行上限（实测 44.8KB 时 431）——所以它只在没有 share 注入时出现，
   * 按钮文案也必须明说「未分享」，不能让用户以为自己拿到了一条分享链接。
   */
  const handleShareLocal = (): void => {
    copyText(localPreviewUrl(PLAYER_BASE, encodeDocToUrlParam(doc)));
    setShareNote("本地预览链接：整份文档塞在 URL 里，仅本机可开、不能撤回");
  };

  const handleShareToken = async (): Promise<void> => {
    if (share === null || sharing) return;
    const blocked = shareBlocker(saveStatus, share.currentVersion());
    if (blocked !== null) {
      setShareNote(blocked);
      return;
    }
    setSharing(true);
    setShareNote(null);
    const result = await share.create();
    setSharing(false);
    if (!result.ok) {
      setShareNote(`生成分享链接失败：${result.error.message}`);
      return;
    }
    setLiveToken({ token: result.data.token, docVersion: result.data.version });
    copyText(shareUrl(PLAYER_BASE, result.data.token));
    setShareNote(
      `已生成分享链接（钉在 v${String(result.data.version)}）；按钮会变成「撤回分享链接」，点它旧链接立即失效`,
    );
  };

  /**
   * 撤回（T36-e）：不需要版本、不需要等保存完成——撤回只写 `revoked_at_ms`。
   *
   * 所以这条路径**不经过 `shareBlocker`**：那是"能不能钉版本"的判断，而撤回恰恰相反——
   * 保存冲突、离线、pending 的时候更该允许撤（用户此刻最可能想收回一条不对的链接）。
   */
  const handleShareRevoke = async (): Promise<void> => {
    if (share === null || liveToken === null || revoking) return;
    setRevoking(true);
    setShareNote(null);
    const result = await share.revoke(liveToken.token);
    setRevoking(false);
    if (!result.ok) {
      setShareNote(`撤回失败：${result.error.message}`);
      return;
    }
    setLiveToken(null);
    setShareNote(SHARE_REVOKED_NOTE);
  };
  /** 按钮此刻是哪一态：无注入=local、有注入无活令牌=token、有活令牌=revoke（见 shareModeOf） */
  const shareMode = shareModeOf(share !== null, liveToken !== null);

  const handleAlign = (action: AlignAction): void => {
    const plans = planAlign(
      selectedElements.map((element) => ({ id: element.id, transform: element.transform })),
      action,
      { width: canvas.width, height: canvas.height },
    );
    if (plans.length === 0) return;
    // locked 元素参与几何（仍作 union 基准），但不接收位移：拖拽/缩放/旋转都在交互层
    // 拦住了，对齐这条路不能成为绕过 `locked` 的例外（T16-c4）
    const movable = plans.filter((plan) => {
      const target = selectedElements.find((element) => element.id === plan.id);
      return target !== undefined && !target.locked;
    });
    if (movable.length === 0) return;
    // 计划与现值一致的也要剔掉（T26-c2）：重复点同一个钮不该在撤销栈里留空步
    const changed = filterUnchanged(movable, selectedElements);
    if (changed.length === 0) return;
    // N 个元素各发一条 element.transform，塞进一次 applyDocCommands：
    // 一次 commit = 一次 undo，且不新增命令 kind（不改契约）
    applyDocCommands(
      changed.map(
        (plan): DocCommand => ({
          kind: "element.transform",
          sceneId: scene.id,
          elementId: plan.id,
          transform: { x: plan.x, y: plan.y, w: plan.width, h: plan.height },
        }),
      ),
      "align " + action,
    );
  };

  /**
   * 层级（T15-a）：四条操作都编译成一条或多条 `element.reorder`，塞进一次 `applyDocCommands`
   * —— 一次点击 = 一条历史。No-op（全选 / 已在顶 / 已在底）时 `layerCommands` 返回空数组，
   * 这里直接不发命令，按钮那边也据此置灰。
   */
  const layerIds = scene.elements.map((element) => element.id);
  const selectedIds = selectedElements.map((element) => element.id);
  const layerDisabled = useMemo(() => {
    const disabled: Record<string, boolean> = {};
    for (const item of LAYER_ACTIONS) {
      disabled[item.op] = layerCommands(scene.id, layerIds, selectedIds, item.op).length === 0;
    }
    return disabled;
  }, [scene.id, layerIds, selectedIds]);

  const handleLayer = (op: LayerOp): void => {
    const commands = layerCommands(scene.id, layerIds, selectedIds, op);
    if (commands.length === 0) return;
    applyDocCommands(commands, "layer " + op);
  };

  return (
    <header data-role="editor-topbar" style={BAR_STYLE}>
      {props.onNew === undefined ? null : (
        <button
          type="button"
          data-role="new-doc"
          style={{ ...MUTED_STYLE, cursor: "pointer" }}
          onClick={props.onNew}
        >
          新建
        </button>
      )}
      {props.onHistory === undefined || versionHistory === null ? null : (
        <button
          type="button"
          data-role="version-history-open"
          style={{ ...MUTED_STYLE, cursor: "pointer" }}
          onClick={props.onHistory}
        >
          历史
        </button>
      )}
      {props.onAssets === undefined || assets === null ? null : (
        <button
          type="button"
          data-role="assets-open"
          style={{ ...MUTED_STYLE, cursor: "pointer" }}
          onClick={props.onAssets}
        >
          素材库
        </button>
      )}
      {props.onTrash === undefined || trash === null ? null : (
        <button
          type="button"
          data-role="trash-open"
          style={{ ...MUTED_STYLE, cursor: "pointer" }}
          onClick={props.onTrash}
        >
          回收站
        </button>
      )}
      {props.onMoveToTrash === undefined || trash === null ? null : (
        <button
          type="button"
          data-role="move-to-trash"
          style={{ ...MUTED_STYLE, cursor: "pointer" }}
          onClick={props.onMoveToTrash}
        >
          {props.moveToTrashLabel ?? "移到回收站"}
        </button>
      )}
      <span data-role="editor-topbar-title" style={TITLE_STYLE}>
        {doc.title}
      </span>
      <span data-role="editor-topbar-scene" style={MUTED_STYLE}>
        当前场景：{scene.name}
      </span>
      {/*
        画布尺寸：只读。做成 <button> 而不是 <span> 是为了让理由能"点开"——
        纯 title 提示在触屏与键盘上都拿不到，而"为什么不能改"恰恰是这里唯一需要传达的信息。
        aria-expanded 让读屏也能知道这块是可展开的说明，不是可编辑的字段。
      */}
      <button
        type="button"
        data-role="canvas-size"
        aria-expanded={canvasNote}
        title={CANVAS_LOCK_REASON}
        style={{ ...MUTED_STYLE, border: "none", background: "transparent", font: "inherit", padding: 0, cursor: "pointer" }}
        onClick={() => {
          setCanvasNote(!canvasNote);
        }}
      >
        {canvasSizeLabel(canvas)} · {canvasAspectLabel(canvas)} · 锁定
      </button>
      {canvasNote ? (
        <span
          data-role="canvas-lock-note"
          style={{
            ...MUTED_STYLE,
            position: "absolute",
            top: "100%",
            left: 0,
            zIndex: 20,
            maxWidth: "42ch",
            marginTop: "var(--space-2)",
            padding: "var(--space-3)",
            border: "var(--border-width) solid var(--color-border)",
            borderRadius: "var(--radius-md, 6px)",
            backgroundColor: "var(--color-bg-surface)",
            lineHeight: 1.5,
          }}
        >
          {CANVAS_LOCK_REASON}
        </span>
      ) : null}
      <label style={{ ...MUTED_STYLE, display: "flex", alignItems: "center", gap: "4px" }}>
        主题
        <select
          data-role="theme-select"
          value={theme}
          onChange={(event) => {
            handleTheme(event.target.value);
          }}
          style={{
            font: "inherit",
            color: "var(--color-text)",
            backgroundColor: "var(--color-bg-surface)",
            border: "var(--border-width) solid var(--color-border)",
            borderRadius: "4px",
            padding: "1px 2px",
          }}
        >
          {themeNames.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        data-role="editor-topbar-share"
        data-share-mode={shareMode}
        style={{ ...MUTED_STYLE, cursor: "pointer" }}
        onClick={() => {
          if (shareMode === "local") handleShareLocal();
          else if (shareMode === "revoke") void handleShareRevoke();
          else void handleShareToken();
        }}
      >
        {copied
          ? "已复制"
          : sharing
            ? "生成中…"
            : revoking
              ? "撤回中…"
              : shareButtonLabel(shareMode)}
      </button>
      {shareNote === null ? null : (
        <span data-role="share-note" style={MUTED_STYLE}>
          {shareNote}
        </span>
      )}
      <span data-role="editor-align-group" style={ALIGN_GROUP_STYLE}>
        {ALIGN_ACTIONS.map((item) => (
          <button
            key={item.action}
            type="button"
            data-role={"ui-align-" + item.action}
            disabled={selectedElements.length < item.min}
            style={{
              ...ALIGN_BUTTON_STYLE,
              ...MUTED_STYLE,
              cursor: selectedElements.length < item.min ? "default" : "pointer",
              opacity: selectedElements.length < item.min ? 0.4 : 1,
            }}
            onClick={() => { handleAlign(item.action); }}
          >
            {item.label}
          </button>
        ))}
      </span>
      <span data-role="editor-layer-group" style={ALIGN_GROUP_STYLE}>
        {LAYER_ACTIONS.map((item) => (
          <button
            key={item.op}
            type="button"
            data-role={item.role}
            disabled={layerDisabled[item.op]}
            style={{
              ...ALIGN_BUTTON_STYLE,
              ...MUTED_STYLE,
              cursor: layerDisabled[item.op] ? "default" : "pointer",
              opacity: layerDisabled[item.op] ? 0.4 : 1,
            }}
            onClick={() => { handleLayer(item.op); }}
          >
            {item.label}
          </button>
        ))}
      </span>
      <span data-role="editor-topbar-save" style={{ ...MUTED_STYLE, ...SPACER_STYLE }}>
        保存状态：未接入
      </span>
    </header>
  );
}
