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
import { setFieldValue } from "@repo/element-spec";
import { applyCommand, createStore } from "@repo/editor-core";
import type { DocCommand, DocStore, HistoryDepth } from "@repo/editor-core";

/** 一次字段改动：[点分路径, 新值]；路径口径与 Inspector 的 `field.key` 完全一致 */
export type FieldChange = readonly [path: string, value: unknown];

/** T30 画布固定渲染第一条场景；点左栏场景只改高亮、不换画布内容（联动归 T31） */
const CANVAS_SCENE_INDEX = 0;

export interface EditorContextValue {
  doc: Doc;
  /** 画布当前渲染的场景（scenes[CANVAS_SCENE_INDEX]） */
  scene: Scene;
  /** 作品级画布（尺寸与换算基准的唯一来源） */
  canvas: Canvas;
  selectedElementId: string | null;
  /** 从当前场景按 id 查出的那一个元素本体（不是副本） */
  selectedElement: Element | null;
  /** 只改选中态；null 表示点空白取消选中 */
  select: (id: string | null) => void;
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
}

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
}: EditorProviderProps): ReactNode {
  /** 历史栈只在这里有一份：createStore 无副作用，StrictMode 下重建也不会串状态 */
  const storeRef = useRef<DocStore | null>(null);
  const store = storeRef.current ?? createStore(initialDoc);
  storeRef.current = store;

  const [doc, setDoc] = useState<Doc>(() => store.getDoc());
  const [depth, setDepth] = useState<HistoryDepth>(() => store.getDepth());
  const [selectedElementId, setSelectedElementId] = useState<string | null>(initialSelectedId);

  const scene = initialSceneOf(doc);
  const selectedElement =
    selectedElementId === null ? null : (findElement(scene, selectedElementId) ?? null);

  // 换源（`?doc=` 或远端加载完成）时重置历史，否则栈里挂的还是旧文档的快照
  useEffect(() => {
    if (store.getDoc() !== initialDoc) store.reset(initialDoc);
  }, [store, initialDoc]);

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

  const select = useCallback((id: string | null): void => {
    setSelectedElementId(id);
  }, []);

  /** 唯一的写入站点：把多条改动折进一次 commit，未触及分支保持引用不变 */
  const applyChanges = useCallback(
    (elementId: string, changes: readonly FieldChange[], label: string): void => {
      const prev = store.getDoc();
      const target = prev.scenes[CANVAS_SCENE_INDEX];
      if (target === undefined) return;
      const index = target.elements.findIndex((element) => element.id === elementId);
      if (index < 0) return;

      let next: Element | undefined = target.elements[index];
      if (next === undefined) return;
      for (const [path, value] of changes) {
        // setFieldValue 校验 path 是否在该元素 spec.fields 内，非法即抛错；
        // 它返回新对象并做结构共享，历史快照的前后引用因此稳定
        next = setFieldValue(next, path, value);
      }

      const elements = target.elements.slice();
      elements[index] = next;
      const scenes = prev.scenes.slice();
      scenes[CANVAS_SCENE_INDEX] = { ...target, elements };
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
      for (const command of commands) {
        const result = applyCommand(next, command);
        if (!result.ok) return false;
        next = result.doc;
      }
      if (next === from) return true;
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

  const value = useMemo<EditorContextValue>(
    () => ({
      doc,
      scene,
      canvas: doc.canvas,
      selectedElementId,
      selectedElement,
      select,
      patchField,
      patchFields,
      undo,
      redo,
      canUndo: depth.undo > 0,
      canRedo: depth.redo > 0,
      applyDocCommands,
    }),
    [
      doc,
      scene,
      selectedElementId,
      selectedElement,
      select,
      patchField,
      patchFields,
      undo,
      redo,
      depth.undo,
      depth.redo,
      applyDocCommands,
    ],
  );

  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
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
