/**
 * 素材库抽屉（CAN-01b）：列出当前项目已就绪的音频，点「插入」把它变成时间轴上的音频条。
 *
 * 分两层：
 * - `AssetsPanel`：**哑组件**，只吃 props（列表、忙碌、错误、回调）。它不知道 doc、不知道命令，
 *   于是"按钮点了会发生什么"全在宿主里，可以单独渲染测。
 * - `AssetsHost`：宿主，从 context 取 `assets` 来源与 `applyDocCommands`，
 *   把 `getPublicAssetUrl` → `planAudioInsertion` → `audio.add` 串起来，失败原因走同一条
 *   `reportCommandError` 提示条（不另造一套弹窗）。
 *
 * 为什么不用 `assets.add` 之外的入口：插入必须是**一条命令、一次历史**，这样 `Ctrl+z` 一次撤掉。
 * 也不要拿签名 URL 当 `src`——它五分钟就过期，写进 doc 会让作品之后静默（见 docs 122）。
 */
import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { AssetSummary } from "@repo/data";
import { uniqueAudioCueId } from "@repo/editor-core";
import { useEditor } from "./app-provider.tsx";
import { assetDurationLabel, assetReferences, assetSizeLabel, planAudioInsertion } from "./asset-insert.ts";
import { planAssetUpload } from "./asset-upload.ts";

const PANEL_STYLE = {
  position: "absolute",
  top: "calc(100% + var(--space-3))",
  right: "var(--space-4)",
  width: "320px",
  maxHeight: "60vh",
  overflowY: "auto",
  padding: "var(--space-4)",
  border: "var(--border-width) solid var(--color-border)",
  borderRadius: "var(--radius-md, 6px)",
  backgroundColor: "var(--color-bg-surface)",
  boxShadow: "0 8px 24px rgb(0 0 0 / 0.12)",
  fontFamily: "var(--font-family-ui)",
  fontSize: "var(--font-size-sm)",
  zIndex: 30,
} as const;

const ROW_STYLE = {
  display: "flex",
  alignItems: "center",
  gap: "var(--space-3)",
  padding: "var(--space-2) 0",
  borderTop: "var(--border-width) solid var(--color-border)",
} as const;

export interface AssetsPanelProps {
  readonly items: readonly AssetSummary[];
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
  const { items, loading, error, busy, onInsert, onRemove, onUpload, onClose } = props;
  /** 待确认删除的素材 id；null 表示没有确认态 */
  const [confirming, setConfirming] = useState<string | null>(null);
  return (
    <div data-role="assets-panel" style={PANEL_STYLE}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
        <strong style={{ fontWeight: "var(--font-weight-medium)" }}>素材库</strong>
        <span style={{ color: "var(--color-text-muted)" }}>音频</span>
        <button
          type="button"
          data-role="assets-close"
          style={{ marginLeft: "auto", border: "none", background: "transparent", cursor: "pointer" }}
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

      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)", marginTop: "var(--space-3)" }}>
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
          上传音频
          <input
            type="file"
            accept="audio/*"
            data-role="asset-upload-input"
            disabled={busy}
            style={{ display: "none" }}
            onChange={(event) => {
              const picked = event.target.files?.[0];
              // 清空 value：同一个文件连选两次时 change 不会触发，用户会以为按钮坏了
              event.target.value = "";
              if (picked === undefined) return;
              onUpload(picked);
            }}
          />
        </label>
        <span style={{ color: "var(--color-text-muted)", fontSize: "var(--font-size-xs, 11px)" }}>
          单条 ≤ 50MB，只收音频
        </span>
      </div>

      {loading ? (
        <p data-role="assets-loading" style={{ color: "var(--color-text-muted)", marginTop: "var(--space-3)" }}>
          正在读取素材…
        </p>
      ) : null}

      {!loading && error === null && items.length === 0 ? (
        <p data-role="assets-empty" style={{ color: "var(--color-text-muted)", marginTop: "var(--space-3)" }}>
          这个项目还没有音频素材。点上面「上传音频」把文件传进来，传完就会出现在这里。
        </p>
      ) : null}

      {items.map((asset) => (
        <div key={asset.id} data-role="asset-row" data-asset-id={asset.id} style={ROW_STYLE}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {asset.fileName}
            </div>
            <div style={{ color: "var(--color-text-muted)", fontSize: "var(--font-size-xs, 11px)" }}>
              {assetDurationLabel(asset.durationMs)} · {assetSizeLabel(asset.byteSize)}
            </div>
          </div>
          <button
            type="button"
            data-role="asset-remove"
            disabled={busy}
            style={{ border: "none", background: "transparent", color: "var(--color-danger, #b42318)", font: "inherit", cursor: busy ? "wait" : "pointer", padding: "0 2px" }}
            onClick={() => {
              if (confirming !== asset.id) {
                // 第一次点只换文案：素材是硬删，误点的代价是不可撤销
                setConfirming(asset.id);
                return;
              }
              setConfirming(null);
              onRemove(asset.id);
            }}
          >
            {confirming === asset.id ? "确认删" : "删"}
          </button>
          <button
            type="button"
            data-role="asset-insert"
            disabled={busy}
            style={{ border: "var(--border-width) solid var(--color-border)", borderRadius: "4px", padding: "2px 8px", background: "transparent", font: "inherit", cursor: busy ? "wait" : "pointer" }}
            onClick={() => {
              onInsert(asset.id);
            }}
          >
            插入当前场景
          </button>
        </div>
      ))}
    </div>
  );
}

export function AssetsHost(props: { readonly onClose: () => void }): ReactNode {
  const { assets, scene, doc, applyDocCommands, reportCommandError } = useEditor();
  const [items, setItems] = useState<readonly AssetSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback((): void => {
    if (assets === null) return;
    void assets.list().then((res) => {
      if (res.ok) {
        // 只留音频：素材库这一屏是给音频条用的，图片素材塞进来只会让人以为能拖上画布
        setItems(res.data.filter((asset) => asset.mimeType.startsWith("audio/")));
      } else {
        setError(res.error.message);
      }
    });
  }, [assets]);

  useEffect(() => {
    load();
  }, [load]);

  const handleRemove = useCallback(
    (assetId: string): void => {
      if (assets === null) return;
      // 先查引用：删掉被时间轴用着的素材，作品能打开、块还在，只是没有声音——
      // 这种"静默损坏"必须在按下确认那一刻拦住，并说明被谁用着
      const refs = assetReferences(doc, assetId);
      if (refs.length > 0) {
        reportCommandError(
          "删除素材",
          `有 ${String(refs.length)} 条音频条还在用它（${refs.map((ref) => `${ref.sceneId}/${ref.cueId}`).join("、")}），先删掉那些音频条再删素材`,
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
        // 重新拉一次列表：新素材的 fileName / 大小 / 时长都由库算，前端不拼这条记录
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
          reportCommandError("插入音频", "素材已不在列表里，重开素材库再试");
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
    [assets, items, scene, applyDocCommands, reportCommandError],
  );

  if (assets === null) return null;
  return (
    <AssetsPanel
      items={items ?? []}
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
