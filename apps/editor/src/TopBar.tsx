/**
 * 顶栏（T30 五区之一）。
 *
 * 只做静态展示：作品名、当前场景名、保存状态占位。
 * 明确不做：接 T24 自动保存、显示假的"已保存 HH:MM"——保存链路还没开工，
 * 这里出现任何"看起来已保存"的信息都是骗人。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, CSSProperties, ReactNode } from "react";
import { applyTheme, readTheme, themeNames, type ThemeName } from "@repo/ui";
import { useEditor } from "./app-provider.tsx";
import { readStoredTheme, storeTheme } from "./theme-pref.ts";
import { encodeDocToUrlParam } from "./share-link.ts";
import { planExportLink, planStillLink } from "./export-link.ts";
import {
  buildProjectFile,
  parseProjectFile,
  projectFileStamp,
  projectFileStem,
  projectFileName,
  serializeProjectFile,
} from "./project-file.ts";
import { readFileBytes, saveBinaryFile, saveJsonFile } from "./project-file-io.ts";
import { bundleFileName, isZipBytes } from "./project-bundle.ts";
import { buildProjectBundle } from "./project-bundle-io.ts";
import { importProjectBundle } from "./project-bundle-import.ts";
import type { AssetSink } from "./project-bundle-import.ts";
import { PLAYER_BASE } from "./player-base.ts";
import type { ShareTier } from "@repo/data";
import {
  SHARE_REVOKED_NOTE,
  SHARE_REPUBLISH_HINT,
  SHARE_REPUBLISH_LABEL,
  liveShareNote,
  publicShareUrl,
  shareCreatedNoteFor,
  SHARE_TIERS,
  localPreviewUrl,
  shareBlocker,
  shareButtonLabel,
  shareModeOf,
  shareUrl,
} from "./share-flow.ts";
import { CANVAS_LOCK_REASON, canvasAspectLabel, canvasSizeLabel } from "./canvas-info.ts";
import type { ProjectState } from "./project-state.ts";
import { ProjectStateChip } from "./project-state-chip.tsx";
import { PlayStatsPanel } from "./PlayStatsPanel.tsx";

const BAR_STYLE: CSSProperties = {
  position: "relative",
  display: "flex",
  alignItems: "center",
  gap: "var(--space-4)",
  flexWrap: "nowrap",
  /*
    这里**不能**写 overflow: hidden。顶栏的「导出 ▾」菜单是既有 header 的绝对定位子元素，
    header 一裁切，菜单就被顶栏下沿切掉（真机截图：菜单只剩一条缝、还被下面的画布盖住）。
    溢出由三段自己管：中段 minWidth:0 + overflow:hidden 负责收窄，
    左右两段 flexShrink:0 保证不被压。header 只管层叠顺序。
  */
  zIndex: 20,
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
  /*
    标题必须能被压缩，否则中段其余控件全被挤出可视区。
    压缩前：标题是 nowrap 的 flex item，`min-width: auto` 让它保持 min-content（整个标题）
    宽度，中段 `overflow: hidden` 就把「当前场景 / 画布尺寸 / 主题 / 网格 / 吸附」整段裁掉
    ——1410px 宽窗口下主题下拉看不见，用户没法切主题。
    修法：标题可缩（minWidth 0）+ 省略号 + 上限 26ch，其余控件保留 min-content。
  */
  minWidth: 0,
  maxWidth: "26ch",
  overflow: "hidden",
  textOverflow: "ellipsis",
};

const MUTED_STYLE: CSSProperties = {
  color: "var(--color-text-muted)",
};

const SPACER_STYLE: CSSProperties = { marginLeft: "auto" };

/** 导出工程的次级菜单：绝对定位在按钮组下方，不参与顶栏排版 */
const MENU_STYLE: CSSProperties = {
  position: "absolute",
  top: "100%",
  left: 0,
  zIndex: 30,
  display: "flex",
  flexDirection: "column",
  minWidth: "15rem",
  marginTop: 4,
  padding: 4,
  gap: 2,
  border: "var(--border-width) solid var(--color-border)",
  backgroundColor: "var(--color-bg-surface)",
  boxShadow: "0 6px 20px rgb(0 0 0 / 18%)",
};

const MENU_ITEM_STYLE: CSSProperties = {
  textAlign: "left",
  border: "none",
  background: "transparent",
  font: "inherit",
  color: "var(--color-text)",
  padding: "6px 8px",
  cursor: "pointer",
};

/**
 * 顶栏按钮的统一外形。
 *
 * `whiteSpace: nowrap` + `flexShrink: 0` 不是审美，是修一个真 bug：顶栏塞了十来个按钮、
 * 宽度不够时每个按钮被压到一两个字宽，文字就竖着排（截图里「导/出/视/频」）。
 * 这两条保证"要么完整显示，要么整颗被裁掉"，不会出现半截竖排。
 */
const BUTTON_STYLE: CSSProperties = {
  font: "inherit",
  color: "inherit",
  background: "transparent",
  border: "none",
  padding: "0 2px",
  cursor: "pointer",
  whiteSpace: "nowrap",
  flexShrink: 0,
};

const MUTED_BUTTON_STYLE: CSSProperties = { ...MUTED_STYLE, ...BUTTON_STYLE };

/** 顶栏三段：左（文档动作）/ 中（作品信息与视图开关，唯一可压缩）/ 右（发布与产出） */
const GROUP_STYLE: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "var(--space-3)",
  flexShrink: 0,
  whiteSpace: "nowrap",
};

const CENTER_GROUP_STYLE: CSSProperties = {
  ...GROUP_STYLE,
  flexShrink: 1,
  flex: "1 1 auto",
  minWidth: 0,
  overflow: "hidden",
  position: "relative",
};

const NOWRAP_MUTED_STYLE: CSSProperties = { ...MUTED_STYLE, whiteSpace: "nowrap" };

/** 导出菜单挂在右组，右对齐——左对齐会顶出窗口右边 */
const MENU_STYLE_RIGHT: CSSProperties = { ...MENU_STYLE, left: "auto", right: 0 };

const MENU_WRAP_STYLE: CSSProperties = { position: "relative", display: "inline-flex", alignItems: "center" };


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
  /**
   * T47 项目连接态。缺省（只连了部分 source 的旧调用方）按"已连接"渲染，
   * 不会平白多出一个「未连接项目」。
   */
  readonly projectState?: ProjectState | undefined;
  /**
   * T48c 视图偏好。缺省按"网格关、吸附开"渲染且不接管点击——
   * 老调用方（测试里直接挂 TopBar）不会突然多出两个点不动的开关。
   */
  readonly showGrid?: boolean | undefined;
  readonly snapEnabled?: boolean | undefined;
  readonly onToggleGrid?: (() => void) | undefined;
  readonly onToggleSnap?: (() => void) | undefined;
}

export function TopBar(props: TopBarProps): ReactNode {
  const {
    doc,
    scene,
    canvas,
    applyDocCommands,
    versionHistory,
    trash,
    share,
    assets,
    saveStatus,
    replaceDoc,
  } = useEditor();
  const [copied, setCopied] = useState(false);
  const [sharing, setSharing] = useState(false);
  /** 分享这条线的即时反馈：阻断原因 / 失败原文 / 成功后的版本号，都落在这里 */
  const [shareNote, setShareNote] = useState<string | null>(null);
  /** 当前生效的那一条令牌（T36-e）。它决定按钮是「生成」还是「撤回」 */
  /** T36-g：多带一个 expiresAtMs（null = 旧链接不限期），顶栏要分开说两种话 */
  const [liveToken, setLiveToken] = useState<{
    token: string;
    docVersion: number;
    expiresAtMs: number | null;
    kind: ShareTier;
    slug: string | null;
    downloadAllowed: boolean;
  } | null>(null);
  /**
   * 下一次发布要用的档位与下载开关（`T61`）。只影响"下一次生成"：
   * 已发布的那条不会因为我们切了下拉就变档——换档必须显式撤回再发（撤回的语义只有一个入口）。
   */
  const [tier, setTier] = useState<ShareTier>("link");
  const [downloadAllowed, setDownloadAllowed] = useState(true);
  const [revoking, setRevoking] = useState(false);
  // 主题是「界面偏好」不是「作品数据」：只落 localStorage，不进 doc、不进撤销栈
  const [theme, setTheme] = useState<ThemeName>(() => readStoredTheme(window.localStorage));
  /** 「导出视频」的即时反馈：被拒的原因，或"已打开播放页"（`EXP-08`） */
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [stillNote, setStillNote] = useState<string | null>(null);
  /** 「导出/导入工程」的即时反馈（`P-07`）：成功文件名、或拒绝的具体原因 */
  const [projectNote, setProjectNote] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  /**
   * 「导出工程」的次级菜单开关。
   *
   * 为什么把两个按钮收成一个：`P-07` 的工程文件（JSON，素材靠 URL）与 `P-07b` 的工程包
   * （ZIP，素材打进去）是**同一件事的两种打包深度**，并排两个按钮逼用户先分辨差别。
   * 默认动作给高频的那个（JSON 即时出、同环境导入素材仍在），含素材的收进 ▾ 里，
   * 并在菜单项上直接写清"含素材/不含素材"——选择依据写在选项上，不写在说明书里。
   */
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportWrapRef = useRef<HTMLSpanElement | null>(null);
  /** 画布尺寸的气泡：默认收起，点一下展开理由（不靠 hover 提示，触屏上 title 根本出不来） */
  const [canvasNote, setCanvasNote] = useState(false);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const closeOnOutside = (event: MouseEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (exportWrapRef.current?.contains(target) === true) return;
      setExportMenuOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutside);
    return () => {
      document.removeEventListener("mousedown", closeOnOutside);
    };
  }, [exportMenuOpen]);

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
      if (result.data !== null) {
        // 生效中这条要说全：档位、地址/令牌、钉的版本、有效期、下载开关（`T61-b`）。
        // 只报令牌不报"允许下载"的话，用户改完开关会以为改成功了。
        setShareNote(liveShareNote(PLAYER_BASE, result.data));
        // 档位与开关默认对齐"正在生效的那条"：不这样的话，一进页面按钮就显示
        // 「撤回并重新发布」——用户没改任何东西，界面却说他改了。
        setTier(result.data.kind);
        setDownloadAllowed(result.data.downloadAllowed);
      }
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

  const handleShareToken = async (prefix = ""): Promise<void> => {
    if (share === null || sharing) return;
    const blocked = shareBlocker(saveStatus, share.currentVersion());
    if (blocked !== null) {
      setShareNote(blocked);
      return;
    }
    setSharing(true);
    setShareNote(null);
    const result = await share.create({ kind: tier, downloadAllowed });
    setSharing(false);
    if (!result.ok) {
      setShareNote(`生成分享链接失败：${result.error.message}`);
      return;
    }
    setLiveToken({
      token: result.data.token,
      docVersion: result.data.version,
      expiresAtMs: result.data.expiresAtMs,
      kind: result.data.kind,
      slug: result.data.slug,
      downloadAllowed: result.data.downloadAllowed,
    });
    // 两档给的是两种地址：链接 `?s=`，公开页 `?p=`
    copyText(
      result.data.kind === "public" && result.data.slug !== null
        ? publicShareUrl(PLAYER_BASE, result.data.slug)
        : shareUrl(PLAYER_BASE, result.data.token),
    );
    setShareNote(
      prefix +
        shareCreatedNoteFor({
          tier: result.data.kind,
          docVersion: result.data.version,
          expiresAtMs: result.data.expiresAtMs,
          slug: result.data.slug,
          downloadAllowed: result.data.downloadAllowed,
          playerBase: PLAYER_BASE,
        }),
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
  /**
   * 导出视频（`EXP-08`）：导出能力在播放页，这里只负责把人送过去并带上 `export=1`。
   *
   * 链接形态跟随分享态：**有活令牌就用令牌**（撤得回、按版本钉住），没有才退回
   * 本地快照。两种链接都带 `export=1`，播放页据此在文档就绪后自动开导一次。
   *
   * 为什么用 `window.open` 而不是自己 `location.href`：编辑现场不能被导航掉——
   * 用户还要继续改。新标签页打开，编辑状态、撤销栈、未保存内容全留在原地。
   */
  const handleExportVideo = (): void => {
    const plan = planExportLink(
      PLAYER_BASE,
      liveToken === null
        ? { kind: "local", docParam: encodeDocToUrlParam(doc) }
        : { kind: "share", token: liveToken.token },
    );
    if (!plan.ok) {
      setExportNote(plan.reason);
      return;
    }
    const opened = window.open(plan.url, "_blank", "noopener,noreferrer");
    setExportNote(
      opened === null
        ? "浏览器拦了新标签页：允许弹窗后重试，或复制分享链接自己加 &export=1"
        : liveToken === null
          ? "已在新标签页开始导出（用的是本地快照，撤回不了）"
          : "已在新标签页开始导出（用的是分享令牌钉住的版本）",
    );
  };

  /**
   * 导出静帧（`P-06`）：与导出视频同一条路——把"用哪份文档"编进链接，播放页负责
   * 按画布原始分辨率拍一张 PNG。参数是 `still=1`，其余（令牌/本地快照、弹窗策略、失败回话）
   * 全部复用上面那套，不另起一套"要不要分享"的判断。
   */
  const handleExportStill = (): void => {
    const plan = planStillLink(
      PLAYER_BASE,
      liveToken === null
        ? { kind: "local", docParam: encodeDocToUrlParam(doc) }
        : { kind: "share", token: liveToken.token },
    );
    if (!plan.ok) {
      setStillNote(plan.reason);
      return;
    }
    const opened = window.open(plan.url, "_blank", "noopener,noreferrer");
    setStillNote(
      opened === null
        ? "浏览器拦了新标签页：允许弹窗后重试，或复制分享链接自己加 &still=1"
        : "已在新标签页导出当前场景的 PNG（画布原始分辨率）",
    );
  };

  /**
   * 导出工程（`P-07`）：把整份 doc 写成一个 JSON 文件直接下载。
   *
   * 不经过播放页、不经过服务端：这是一份"作品数据"的拷贝，与渲染无关。
   * 素材仍以 URL 引用——跨账号导入后素材会断，这条限制写在 `project-file.ts` 的文件头。
   */
  const handleExportProject = (): void => {
    const nowMs = Date.now();
    const name = projectFileName(doc.title, nowMs);
    saveJsonFile(serializeProjectFile(buildProjectFile(doc, nowMs)), name);
    setProjectNote(`已导出 ${name}`);
  };

  /**
   * 导出工程包（`P-07b`）：素材一起打进 zip，用于跨账号迁移。
   *
   * 素材取不到的**不阻断**导出，只在提示里如实报数量——用户要的是"把作品带走"，
   * 一张跨域图拿不到不该让整次备份失败；但也不能悄悄漏，所以必须说。
   */
  const [bundling, setBundling] = useState(false);
  const handleExportBundle = async (): Promise<void> => {
    if (bundling) return;
    setBundling(true);
    setProjectNote("正在打包素材…");
    try {
      const nowMs = Date.now();
      const result = await buildProjectBundle(doc, nowMs);
      saveBinaryFile(result.bytes, result.fileName, "application/zip");
      const skipped =
        result.skipped.length === 0
          ? ""
          : `；${String(result.skipped.length)} 个素材取不到（跨域/失效），包里只有 JSON 引用`;
      setProjectNote(
        `已导出 ${result.fileName}（含 ${String(result.included)} 个素材${skipped}）`,
      );
    } catch (error) {
      setProjectNote(`打包失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBundling(false);
    }
  };

  /**
   * 导入工程（`P-07`）：读文件 → 解析校验 → 整份替换。
   *
   * 三步都留痕：读失败、格式不对、成功各说一句人话。**不做"部分导入"**——
   * 校验不过就一个字段都不动，避免半新半旧的文档（那种状态比导入失败难收拾得多）。
   */
  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    // 清掉 value：同一个文件连选两次也要能触发 change
    input.value = "";
    if (file === undefined) return;

    let bytes: Uint8Array;
    try {
      bytes = await readFileBytes(file);
    } catch (error) {
      setProjectNote(`读取文件失败：${String(error)}`);
      return;
    }

    // 工程包：按魔数判断，不看扩展名（用户可能改了名，也可能直接选 .zip）
    if (isZipBytes(bytes)) {
      const sink: AssetSink | null =
        assets === null
          ? null
          : {
              upload: (assetFile) => assets.upload(assetFile),
              urlFor: (assetId) => assets.url(assetId),
              remove: (assetId) => assets.remove(assetId),
            };
      const result = await importProjectBundle(bytes, sink);
      if (!result.ok) {
        setProjectNote(result.reason);
        return;
      }
      replaceDoc(result.doc, `导入工程包 ${file.name}`);
      setProjectNote(
        `已导入 ${file.name}：${result.doc.title}（含 ${String(result.assetCount)} 个素材，可撤销）`,
      );
      return;
    }

    const text = new TextDecoder().decode(bytes);
    const parsed = parseProjectFile(text);
    if (!parsed.ok) {
      setProjectNote(parsed.reason);
      return;
    }
    replaceDoc(parsed.file.doc, `导入工程 ${file.name}`);
    setProjectNote(`已导入 ${file.name}：${parsed.file.doc.title}（可撤销）`);
  };

  /** 按钮此刻是哪一态：无注入=local、有注入无活令牌=token、有活令牌=revoke（见 shareModeOf） */
  const shareMode = shareModeOf(share !== null, liveToken !== null);

  /**
   * 已有生效分享，而当前选的档位/下载开关与它不同 = "想换一条"。
   *
   * 这一态必须单独识别：库里一项目只能有一条有效分享（`share_tokens_one_live_idx`），
   * 直接再发一次会**悄悄撤掉**旧的那条，用户会以为是"多发了一条"。所以把它显式化成
   * 一个动作（撤回 + 发布），并在按钮上写清楚，而不是藏成副作用。
   *
   * 上一版把这些控件在"已有生效分享"时整个藏起来，实测直接踩坑：用户想发公开页，
   * 却找不到入口（必须先撤回，而撤回这一步没有任何提示）——藏起来不是"更干净"，是"更不可达"。
   */
  const draftDirty =
    liveToken !== null && (liveToken.kind !== tier || liveToken.downloadAllowed !== downloadAllowed);

  /** 换档 = 先撤回旧的、再按当前档位发一条新的。撤回成功但新发失败时要说清"现在什么都没有"，别让用户以为旧链接还活着 */
  const handleRepublish = async (): Promise<void> => {
    if (share === null || liveToken === null || revoking) return;
    setRevoking(true);
    setShareNote(null);
    const revoked = await share.revoke(liveToken.token);
    setRevoking(false);
    if (!revoked.ok) {
      setShareNote(`撤回旧分享失败，未重新发布：${revoked.error.message}`);
      return;
    }
    setLiveToken(null);
    await handleShareToken("旧分享已撤回，新链接已生成：");
  };

  /**
   * 对齐与层级两条链（`UI-01`）已整体搬到右栏 `ArrangeBar.tsx`：
   * 它们是选中态操作，放顶栏既挤坏全局信息，又常驻一排不可用的灰钮。
   * DOM 契约（`editor-align-group` / `ui-align-*` / `editor-layer-group` / `ui-layer-*`）
   * 随组件一起搬走，没有改名，既有 e2e 仍按原选择器命得中。
   */

  return (
    <header data-role="editor-topbar" style={BAR_STYLE}>
      {/*
        顶栏三段化。原来是十几个按钮平铺，宽度一不够就被压成竖排单字；
        根因不是样式，是职责混装：文档动作、视图开关、发布与产出全挤在一条 48px 线上。
        剪映的顶栏只有"作品名 + 撤销重做 + 导出"，其余都进各自的栏。
      */}
      <span data-role="topbar-left" style={GROUP_STYLE}>
        {props.onNew === undefined ? null : (
          <button type="button" data-role="new-doc" style={MUTED_BUTTON_STYLE} onClick={props.onNew}>
            新建
          </button>
        )}
        {props.onHistory === undefined || versionHistory === null ? null : (
          <button
            type="button"
            data-role="version-history-open"
            style={MUTED_BUTTON_STYLE}
            onClick={props.onHistory}
          >
            历史
          </button>
        )}
        {props.onAssets === undefined || assets === null ? null : (
          <button
            type="button"
            data-role="assets-open"
            style={MUTED_BUTTON_STYLE}
            onClick={props.onAssets}
          >
            素材库
          </button>
        )}
        {props.onTrash === undefined || trash === null ? null : (
          <button
            type="button"
            data-role="trash-open"
            style={MUTED_BUTTON_STYLE}
            onClick={props.onTrash}
          >
            回收站
          </button>
        )}
        {props.onMoveToTrash === undefined || trash === null ? null : (
          <button
            type="button"
            data-role="move-to-trash"
            style={MUTED_BUTTON_STYLE}
            onClick={props.onMoveToTrash}
          >
            {props.moveToTrashLabel ?? "移到回收站"}
          </button>
        )}
      </span>

      <span data-role="topbar-center" style={CENTER_GROUP_STYLE}>
        <span data-role="editor-topbar-title" style={{ ...TITLE_STYLE, whiteSpace: "nowrap" }}>
          {doc.title}
        </span>
        <span data-role="editor-topbar-scene" style={NOWRAP_MUTED_STYLE}>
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
          style={MUTED_BUTTON_STYLE}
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
              whiteSpace: "normal",
            }}
          >
            {CANVAS_LOCK_REASON}
          </span>
        ) : null}
        <label
          style={{ ...NOWRAP_MUTED_STYLE, display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}
        >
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
        {/*
          T48c：网格 / 吸附两个开关（PRD E-07「网格与吸附可分别开关」）。
          只有宿主给了 onToggle 才画：没有写入口的开关点下去毫无反应，比不画更糟。
        */}
        {props.onToggleGrid === undefined ? null : (
          <label
            style={{ ...NOWRAP_MUTED_STYLE, display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}
          >
            <input
              type="checkbox"
              data-role="editor-toggle-grid"
              checked={props.showGrid ?? false}
              onChange={props.onToggleGrid}
            />
            网格
          </label>
        )}
        {props.onToggleSnap === undefined ? null : (
          <label
            style={{ ...NOWRAP_MUTED_STYLE, display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}
          >
            <input
              type="checkbox"
              data-role="editor-toggle-snap"
              checked={props.snapEnabled ?? true}
              onChange={props.onToggleSnap}
            />
            吸附
          </label>
        )}
      </span>

      <span data-role="topbar-right" style={GROUP_STYLE}>
        {/*
          T61：档位与下载开关只在"要发布一条新的"时出现。已有生效分享时不显示——
          那时改这两个开关不会影响已发布的那条，显示了反而让人以为能改。
        */}
        {share === null ? null : (
          <>
            <select
              data-role="share-tier"
              aria-label="分享档位"
              title={SHARE_TIERS.find((item) => item.value === tier)?.note ?? ""}
              value={tier}
              style={{ ...MUTED_STYLE, cursor: "pointer" }}
              onChange={(event) => {
                const next = event.target.value === "public" ? "public" : "link";
                setTier(next);
              }}
            >
              {SHARE_TIERS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
            <label
              data-role="share-download-label"
              style={{ ...NOWRAP_MUTED_STYLE, display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}
              title="只控制播放页的导出入口（按钮与 ?export=1）；拦不住录屏与抓包"
            >
              <input
                type="checkbox"
                data-role="share-download"
                checked={downloadAllowed}
                onChange={(event) => {
                  setDownloadAllowed(event.target.checked);
                }}
              />
              允许下载
            </label>
          </>
        )}
        {draftDirty ? (
          <span data-role="share-republish-hint" style={{ ...MUTED_STYLE, maxWidth: "32em" }}>
            {SHARE_REPUBLISH_HINT}
          </span>
        ) : null}
        <button
          type="button"
          data-role="editor-topbar-share"
          data-share-mode={shareMode}
          style={MUTED_BUTTON_STYLE}
          onClick={() => {
            if (shareMode === "local") handleShareLocal();
            else if (draftDirty) void handleRepublish();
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
                : draftDirty
                  ? SHARE_REPUBLISH_LABEL
                  : shareButtonLabel(shareMode)}
        </button>
        {shareNote === null ? null : (
          <span data-role="share-note" style={MUTED_STYLE}>
            {shareNote}
          </span>
        )}
        {/* P-08：只有"有生效分享 + 宿主注入了统计读口"才出现入口，否则不画一个点开就报错的按钮 */}
        {liveToken === null || share?.stats === undefined ? null : (
          <PlayStatsPanel token={liveToken.token} load={share.stats} />
        )}
        {/*
          产出统一收进一个「导出 ▾」。原来并排四个按钮（导出视频 / 导出静帧 / 导出工程 / ▾）
          再加一个「导入工程」，光这几颗就吃掉半条顶栏——而它们低频且互斥：
          一次只会做一个，没必要同时摆在脸上。菜单项统一用动词短语，差异写在括号里。
        */}
        <span ref={exportWrapRef} style={MENU_WRAP_STYLE}>
          <button
            type="button"
            data-role="editor-export-more"
            aria-haspopup="menu"
            aria-expanded={exportMenuOpen}
            title="导出视频 / 静帧 / 工程；导入工程也在这里"
            style={MUTED_BUTTON_STYLE}
            onClick={() => {
              setExportMenuOpen((open) => !open);
            }}
          >
            导出 ▾
          </button>
          {exportMenuOpen ? (
            <div role="menu" data-role="editor-export-menu" style={MENU_STYLE_RIGHT}>
              {/*
                前三项的 data-role 沿用原来的按钮名：它们是同一个动作，只是换了入口。
                改名会让 e2e 与用例全断，而"入口换位置"不该改动作的契约。
              */}
              <button
                type="button"
                role="menuitem"
                data-role="editor-export-video"
                style={MENU_ITEM_STYLE}
                onClick={() => {
                  setExportMenuOpen(false);
                  handleExportVideo();
                }}
              >
                导出视频
              </button>
              <button
                type="button"
                role="menuitem"
                data-role="editor-export-still"
                style={MENU_ITEM_STYLE}
                onClick={() => {
                  setExportMenuOpen(false);
                  handleExportStill();
                }}
              >
                导出静帧
              </button>
              <button
                type="button"
                role="menuitem"
                data-role="editor-export-project"
                style={MENU_ITEM_STYLE}
                onClick={() => {
                  setExportMenuOpen(false);
                  handleExportProject();
                }}
              >
                导出工程
              </button>
              <button
                type="button"
                role="menuitem"
                data-role="editor-export-bundle"
                style={MENU_ITEM_STYLE}
                onClick={() => {
                  setExportMenuOpen(false);
                  void handleExportBundle();
                }}
              >
                {bundling ? "打包中…" : "工程包（含素材）"}
              </button>
            </div>
          ) : null}
        </span>
        {exportNote === null ? null : (
          <span data-role="export-note" style={MUTED_STYLE}>
            {exportNote}
          </span>
        )}
        {stillNote === null ? null : (
          <span data-role="still-note" style={MUTED_STYLE}>
            {stillNote}
          </span>
        )}
        <button
          type="button"
          data-role="editor-import-project"
          style={MUTED_BUTTON_STYLE}
          onClick={() => {
            importInputRef.current?.click();
          }}
        >
          导入
        </button>
        {/* 真正的文件选择框藏起来：原生控件在顶栏里既丑又不可控，按钮负责外观 */}
        <input
          ref={importInputRef}
          data-role="import-project-input"
          type="file"
          accept=".json,.zip,application/json,application/zip"
          style={{ display: "none" }}
          onChange={(event) => {
            void handleImportFile(event);
          }}
        />
        {projectNote === null ? null : (
          <span data-role="project-note" style={MUTED_STYLE}>
            {projectNote}
          </span>
        )}
        {/*
          T47：原来这里恒定写「保存状态：未接入」，连上云端项目时也这么写——
          是同一类"界面说了假话"。改成按连接态说话，真实保存进度仍由右下角的
          SaveStatusBadge 负责，顶栏只回答"接没接上"。
        */}
        <span data-role="editor-topbar-save" style={{ ...NOWRAP_MUTED_STYLE, ...SPACER_STYLE }}>
          {props.projectState === undefined || props.projectState.connected
            ? "保存状态：已接入"
            : "保存状态：未接入"}
        </span>
        {props.projectState === undefined ? null : <ProjectStateChip state={props.projectState} />}
      </span>
    </header>
  );
}

