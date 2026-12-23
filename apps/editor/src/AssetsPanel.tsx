/**
 * 素材库抽屉（`CAN-01b` → `T38-a`）：列出当前项目的全部素材（音频 / 图片 / 视频），
 * 音频点「插入」直接变成时间轴上的音频条；图片/视频先能看见、能删，插入路径归 `T38-b`。
 *
 * 分两层：
 * - `AssetsPanel`：**哑组件**，只吃 props（列表、缩略图地址表、忙碌、错误、回调）。它不知道 doc、
 *   不知道命令，于是"按钮点了会发生什么"全在宿主里，可以单独渲染测。
 * - `AssetsHost`：宿主，从 context 取 `assets` 来源与 `applyDocCommands`，
 *   把 `getPublicAssetUrl` → `planAudioInsertion` → `audio.add` 串起来，失败原因走同一条
 *   `reportCommandError` 提示条（不另造一套弹窗）。
 *
 * 缩略图（`T38-a` 的 D1/D2）：本地生成、不落库，地址由 `publicUrl` 推出（同目录 `thumb.webp`）。
 * **取不到就降级成类型图标**——`T38-a` 之前上传的老素材一定没有缩略图对象，破图比没图更难看得多。
 *
 * 为什么插入必须走一条命令：这样 `Ctrl+z` 一次撤掉整条音频。也不要拿签名 URL 当 `src`——
 * 它五分钟就过期，写进 doc 会让作品之后静默（见 docs 122）。
 *
 * 拖进画布（`CAN-01`）：图片/视频的卡片可拖。面板现在是**全屏遮罩浮层**，画布在它下面，
 * 所以要拖到画布上必须临时让浮层"穿透"——`dragstart` 时给遮罩挂 `pointerEvents: none`
 * 并把底色收掉，`dragend`/`drop` 复原。不这么做的话，`drop` 永远落在遮罩上，画布收不到。
 */
import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { uniqueAudioCueId, uniqueElementId } from "@repo/editor-core";
import type { AssetSummary, AssetPublicUrl, DataResult } from "@repo/data";
import { useEditor } from "./app-provider.tsx";
import {
  assetDurationLabel,
  assetReferences,
  assetSizeLabel,
  planAudioInsertion,
  planMediaInsertion,
} from "./asset-insert.ts";
import { isThumbnailable } from "./asset-thumb.ts";
import { ASSET_DRAG_TYPE, encodeAssetDragPayload, type AssetDragPayload } from "./asset-drop.ts";
import { planAssetUpload } from "./asset-upload.ts";

/**
 * 遮罩层：与历史面板 / 回收站同一套（`fixed` 居中 + 半透明底 + 点遮罩关闭）。
 *
 * 这里踩过一次坑：最初写成 `position: "absolute"; top: calc(100% + 12px)`，指望它贴在顶栏下方。
 * 但 `AssetsHost` 是 `editor-shell` 的直接子节点，而 shell 没有 `position: relative`，
 * 于是 `100%` 相对的是**视口高度**——面板被推到屏幕下方可视区之外，看起来就是"点素材库没反应"。
 */
const OVERLAY_STYLE = {
  position: "fixed",
  inset: 0,
  display: "grid",
  placeItems: "center",
  background: "rgba(15, 23, 42, 0.45)",
  zIndex: 30,
} as const;

const PANEL_STYLE = {
  display: "grid",
  gap: 2,
  width: "min(720px, 92vw)",
  maxHeight: "76vh",
  overflowY: "auto",
  padding: "var(--space-4)",
  borderRadius: "10px",
  backgroundColor: "var(--color-bg-surface, #fff)",
  boxShadow: "0 8px 32px rgb(0 0 0 / 0.24)",
  fontFamily: "var(--font-family-ui)",
  fontSize: "var(--font-size-sm)",
} as const;

/** 两列栅格：素材一多，逐行列表会让人滚到怀疑人生；缩略图一眼能扫完 */
const GRID_STYLE = {
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: "var(--space-3)",
  marginTop: "var(--space-3)",
} as const;

const CARD_STYLE = {
  display: "flex",
  flexDirection: "column",
  gap: "var(--space-2)",
  padding: "var(--space-2)",
  border: "var(--border-width) solid var(--color-border)",
  borderRadius: "4px",
  minWidth: 0,
} as const;

const THUMB_BOX_STYLE = {
  position: "relative",
  width: "100%",
  aspectRatio: "16 / 9",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: "3px",
  overflow: "hidden",
  backgroundColor: "rgb(0 0 0 / 0.04)",
} as const;

const MUTED = { color: "var(--color-text-muted)" } as const;

/** 机器读法（`data-asset-kind`）：给测试与 e2e 用，别把中文当标识 */
function kindToken(mimeType: string): "image" | "audio" | "video" | "other" {
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("audio/")) return "audio";
  if (mimeType.startsWith("video/")) return "video";
  return "other";
}

/** 类型读法：列表里要一眼分出音频/图片/视频，MIME 二级类型太细 */
function kindLabel(mimeType: string): string {
  if (mimeType.startsWith("video/")) return "视频";
  if (mimeType.startsWith("image/")) return "图片";
  if (mimeType.startsWith("audio/")) return "音频";
  return "其它";
}

/** 像素尺寸：音频/未知没有像素，显示「—」而不是「0×0」 */
function pixelLabel(asset: AssetSummary): string {
  if (asset.width <= 0 || asset.height <= 0) return "—";
  return `${String(asset.width)}×${String(asset.height)}`;
}

/** 单张缩略图：加载失败（老素材没有 thumb.webp、桶里对象被单独删掉）就换类型图标 */
function Thumb(props: { readonly url: string | undefined; readonly kind: string }): ReactNode {
  const [failed, setFailed] = useState(false);
  if (props.url === undefined || failed) {
    return (
      <span data-role="asset-thumb-fallback" style={{ ...MUTED, fontSize: "var(--font-size-xs, 11px)" }}>
        {props.kind}
      </span>
    );
  }
  return (
    <img
      data-role="asset-thumb"
      src={props.url}
      alt=""
      loading="lazy"
      onError={() => {
        setFailed(true);
      }}
      style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
    />
  );
}

export interface AssetsPanelProps {
  readonly items: readonly AssetSummary[];
  /** assetId → 缩略图 URL；缺项表示没有缩略图（降级成类型图标） */
  readonly thumbs: Readonly<Record<string, string>>;
  readonly loading: boolean;
  readonly error: string | null;
  readonly busy: boolean;
  readonly onInsert: (assetId: string) => void;
  /** 删除：两次点击才生效（库里的删除是硬删，不能一次点掉） */
  readonly onRemove: (assetId: string) => void;
  /** 选到文件：判断与上传都在宿主里，哑组件只管"把用户选的文件交出去" */
  readonly onUpload: (file: File) => void;
  readonly onClose: () => void;
}

export function AssetsPanel(props: AssetsPanelProps): ReactNode {
  const { items, thumbs, loading, error, busy, onInsert, onRemove, onUpload, onClose } = props;
  /** 待确认删除的素材 id；null 表示没有确认态 */
  const [confirming, setConfirming] = useState<string | null>(null);
  /** 正在拖素材：此时遮罩必须"穿透"，否则 drop 全被浮层吃掉，画布一次也收不到 */
  const [dragging, setDragging] = useState(false);

  /**
   * 手势结束的兜底：`dragend` 一定会在拖拽源上触发（无论成功与否），`drop` 只是提前一点。
   * 两个都听，任何一个先到就把穿透收回来——不然拖到一半按 Esc 取消，浮层会一直穿透下去。
   */
  useEffect(() => {
    if (!dragging) return;
    const stop = (): void => {
      setDragging(false);
    };
    window.addEventListener("dragend", stop);
    window.addEventListener("drop", stop);
    return () => {
      window.removeEventListener("dragend", stop);
      window.removeEventListener("drop", stop);
    };
  }, [dragging]);

  return (
    <div
      data-role="assets-overlay"
      data-dragging={dragging ? "true" : "false"}
      style={
        dragging
          ? // 穿透态：底色收掉（让用户看见画布），指针事件放给下面的画布
            { ...OVERLAY_STYLE, background: "transparent", pointerEvents: "none" }
          : OVERLAY_STYLE
      }
      onMouseDown={(event) => {
        // 点遮罩关闭：面板是浮层，点外面就该退出，不需要专门去够右上角的「关闭」
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div data-role="assets-panel" style={PANEL_STYLE} onMouseDown={(event) => { event.stopPropagation(); }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
        <strong style={{ fontWeight: "var(--font-weight-medium)" }}>素材库</strong>
        <span style={MUTED}>音频 / 图片 / 视频</span>
        <button
          type="button"
          data-role="assets-close"
          style={{ marginLeft: "auto", border: "none", background: "transparent", font: "inherit", cursor: "pointer" }}
          onClick={onClose}
        >
          关闭
        </button>
      </div>

      {error === null ? null : (
        <p data-role="assets-error" style={{ color: "var(--color-danger, #b42318)", marginTop: "var(--space-3)" }}>
          {error}
        </p>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)", marginTop: "var(--space-3)", flexWrap: "wrap" }}>
        <label
          data-role="asset-upload"
          style={{
            display: "inline-flex",
            alignItems: "center",
            border: "var(--border-width) solid var(--color-border)",
            borderRadius: "4px",
            padding: "2px 8px",
            cursor: busy ? "wait" : "pointer",
            opacity: busy ? 0.5 : 1,
          }}
        >
          上传素材
          <input
            type="file"
            accept="audio/*,image/*,video/*"
            data-role="asset-upload-input"
            disabled={busy}
            style={{ display: "none" }}
            onChange={(event) => {
              const picked = event.target.files?.[0];
              // 清空 value：同一个文件连选两次时 change 不触发，用户会以为按钮坏了
              event.target.value = "";
              if (picked === undefined) return;
              onUpload(picked);
            }}
          />
        </label>
        <span style={{ ...MUTED, fontSize: "var(--font-size-xs, 11px)" }}>单条 ≤ 50MB</span>
      </div>

      {loading ? (
        <p data-role="assets-loading" style={{ ...MUTED, marginTop: "var(--space-3)" }}>
          正在读取素材…
        </p>
      ) : null}

      {!loading && error === null && items.length === 0 ? (
        <p data-role="assets-empty" style={{ ...MUTED, marginTop: "var(--space-3)" }}>
          这个项目还没有素材。点上面「上传素材」把音频 / 图片 / 视频传进来。
        </p>
      ) : null}

      {items.length === 0 ? null : (
        <div style={GRID_STYLE}>
          {items.map((asset) => {
            // 只有图片/视频能拖上画布：音频的落点在时间轴（按钮），拖它没有意义
            const draggable = !busy && (asset.mimeType.startsWith("image/") || asset.mimeType.startsWith("video/"));
            const payload: AssetDragPayload = {
              id: asset.id,
              fileName: asset.fileName,
              mimeType: asset.mimeType,
              width: asset.width,
              height: asset.height,
            };
            return (
            <div
              key={asset.id}
              data-role="asset-row"
              data-asset-id={asset.id}
              data-asset-kind={kindToken(asset.mimeType)}
              draggable={draggable}
              onDragStart={(event) => {
                if (!draggable) {
                  event.preventDefault();
                  return;
                }
                event.dataTransfer.setData(ASSET_DRAG_TYPE, encodeAssetDragPayload(payload));
                event.dataTransfer.effectAllowed = "copy";
                setDragging(true);
              }}
              onDragEnd={() => {
                setDragging(false);
              }}
              style={{ ...CARD_STYLE, cursor: draggable ? "grab" : "default" }}
            >
              <div style={THUMB_BOX_STYLE}>
                <Thumb url={isThumbnailable(asset.mimeType) ? thumbs[asset.id] : undefined} kind={kindLabel(asset.mimeType)} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div
                  style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                  title={asset.fileName}
                >
                  {asset.fileName}
                </div>
                <div style={{ ...MUTED, fontSize: "var(--font-size-xs, 11px)" }}>
                  {kindLabel(asset.mimeType)} · {pixelLabel(asset)} · {assetDurationLabel(asset.durationMs)} ·{" "}
                  {assetSizeLabel(asset.byteSize)}
                </div>
              </div>
              <div style={{ display: "flex", gap: "var(--space-2)", marginTop: "auto", alignItems: "center" }}>
                <button
                  type="button"
                  data-role="asset-insert"
                  disabled={busy}
                  style={{
                    border: "var(--border-width) solid var(--color-border)",
                    borderRadius: "4px",
                    padding: "2px 8px",
                    background: "transparent",
                    font: "inherit",
                    cursor: busy ? "wait" : "pointer",
                  }}
                  onClick={() => {
                    onInsert(asset.id);
                  }}
                >
                  {asset.mimeType.startsWith("audio/") ? "插入当前场景" : "插入画布"}
                </button>
                <button
                  type="button"
                  data-role="asset-remove"
                  disabled={busy}
                  style={{
                    marginLeft: "auto",
                    border: "none",
                    background: "transparent",
                    color: "var(--color-danger, #b42318)",
                    font: "inherit",
                    cursor: busy ? "wait" : "pointer",
                    padding: "0 2px",
                  }}
                  onClick={() => {
                    if (confirming !== asset.id) {
                      // 第一次点只换文案：素材是硬删，误点的代价不可撤销
                      setConfirming(asset.id);
                      return;
                    }
                    setConfirming(null);
                    onRemove(asset.id);
                  }}
                >
                  {confirming === asset.id ? "确认删" : "删"}
                </button>
              </div>
            </div>
            );
          })}
        </div>
      )}
      </div>
    </div>
  );
}

export function AssetsHost(props: { readonly onClose: () => void }): ReactNode {
  const { assets, scene, doc, applyDocCommands, reportCommandError } = useEditor();
  const [items, setItems] = useState<readonly AssetSummary[] | null>(null);
  const [thumbs, setThumbs] = useState<Readonly<Record<string, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadThumbs = useCallback(
    (list: readonly AssetSummary[]): void => {
      if (assets === null) return;
      // 只给图片/视频取：音频没有画面，白发 N 个请求只会拖慢面板
      const targets = list.filter((asset) => isThumbnailable(asset.mimeType));
      if (targets.length === 0) {
        setThumbs({});
        return;
      }
      void Promise.all(
        targets.map(async (asset): Promise<[string, string] | null> => {
          const res: DataResult<AssetPublicUrl> = await assets.thumbUrl(asset.id);
          return res.ok ? [asset.id, res.data.url] : null;
        }),
      ).then((pairs) => {
        const next: Record<string, string> = {};
        for (const pair of pairs) {
          if (pair !== null) next[pair[0]] = pair[1];
        }
        setThumbs(next);
      });
    },
    [assets],
  );

  const load = useCallback((): void => {
    if (assets === null) return;
    void assets.list().then((res) => {
      if (res.ok) {
        // T38-a 起不再按音频过滤：图片/视频也要在库里看得见（插入路径归 T38-b）
        setItems(res.data);
        loadThumbs(res.data);
      } else {
        setError(res.error.message);
      }
    });
  }, [assets, loadThumbs]);

  useEffect(() => {
    load();
  }, [load]);

  const handleRemove = useCallback(
    (assetId: string): void => {
      if (assets === null) return;
      // 先查引用：删掉被时间轴/画布用着的素材，作品能打开、位置还在，只是没有声音或图不显示——
      // 这种"静默损坏"必须在按下确认那一刻拦住，并说明被谁用着（位置说法用人话，不给 uuid）
      const refs = assetReferences(doc, assetId);
      if (refs.length > 0) {
        reportCommandError(
          "删除素材",
          `有 ${String(refs.length)} 处在用它（${refs.map((ref) => ref.label).join("、")}），先删掉这些位置上的元素再回来删素材`,
        );
        return;
      }
      setBusy(true);
      void assets.remove(assetId).then((res) => {
        setBusy(false);
        if (!res.ok) {
          // 库里还有文档引用着这条素材时，删掉会让那些作品静默；错误原文直接显示，不翻译
          reportCommandError("删除素材", res.error.message);
          return;
        }
        // 删成功后从列表里摘掉，不重新拉全量——用户刚看到的就是这份列表
        setItems((prev) => (prev === null ? null : prev.filter((item) => item.id !== assetId)));
        setThumbs((prev) => {
          const next = { ...prev };
          delete next[assetId];
          return next;
        });
      });
    },
    [assets, doc, reportCommandError],
  );

  const handleUpload = useCallback(
    (file: File): void => {
      if (assets === null) return;
      // 三类拒绝放在上传之前：放到 begin 之后会留一条 pending 行，用户看不见但库里占着
      const plan = planAssetUpload({ fileName: file.name, mimeType: file.type, byteSize: file.size });
      if (!plan.ok) {
        reportCommandError("上传素材", plan.reason);
        return;
      }
      setBusy(true);
      setError(null);
      void assets.upload(file).then((res) => {
        setBusy(false);
        if (!res.ok) {
          reportCommandError("上传素材", res.error.message);
          return;
        }
        if (res.data.thumbFailed === true) {
          // 不当作失败：素材已经在库里了，只是列表里会是类型图标。说清楚，别让人以为上传坏了
          setError("素材已上传，但缩略图没生成出来（列表里会显示类型图标），不影响使用");
        }
        // 重新拉一次列表：宽高时长都由库/直传阶段算好，前端不拼这条记录
        load();
      });
    },
    [assets, load, reportCommandError],
  );

  const handleInsert = useCallback(
    (assetId: string): void => {
      if (assets === null) return;
      setBusy(true);
      setError(null);
      void assets.url(assetId).then((urlRes) => {
        setBusy(false);
        if (!urlRes.ok) {
          reportCommandError("取素材地址", urlRes.error.message);
          return;
        }
        const asset = items?.find((item) => item.id === assetId);
        if (asset === undefined) {
          reportCommandError("插入素材", "素材已不在列表里，重开素材库再试");
          return;
        }
        if (!asset.mimeType.startsWith("audio/")) {
          // T38-b：图片/视频进画布（80% 装框、居中、保比例），与音频是两条路
          const mediaPlan = planMediaInsertion({
            scene,
            canvas: { width: doc.canvas.width, height: doc.canvas.height },
            asset,
            src: urlRes.data.url,
            id: uniqueElementId(scene, asset.mimeType.startsWith("video/") ? "video" : "image"),
          });
          if (!mediaPlan.ok) {
            reportCommandError("插入素材", mediaPlan.reason);
            return;
          }
          applyDocCommands([{ kind: "element.add", sceneId: scene.id, element: mediaPlan.element }], "element.add");
          return;
        }
        const plan = planAudioInsertion({
          scene,
          asset,
          src: urlRes.data.url,
          id: uniqueAudioCueId(scene, "cue"),
        });
        if (!plan.ok) {
          // 计划层拒绝（上限 / 时长未知 / 越界）走同一条提示条，措辞里已带具体数字
          reportCommandError("插入音频", plan.reason);
          return;
        }
        applyDocCommands([{ kind: "audio.add", sceneId: scene.id, cue: plan.cue }], "audio.add");
      });
    },
    [assets, items, scene, doc, applyDocCommands, reportCommandError],
  );

  if (assets === null) return null;
  return (
    <AssetsPanel
      items={items ?? []}
      thumbs={thumbs}
      loading={items === null && error === null}
      error={error}
      busy={busy}
      onUpload={handleUpload}
      onInsert={handleInsert}
      onRemove={handleRemove}
      onClose={props.onClose}
    />
  );
}
