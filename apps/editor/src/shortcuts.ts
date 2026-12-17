/**
 * 全局快捷键的**判据层**（第五十刀 `KEY-01`）。
 *
 * 之前编辑器只有 Cmd/Ctrl+Z 与 Shift+Z 两条（在 `app-provider.tsx` 里单独一个 effect）。
 * 而"选中之后能做什么"全压在执行器上：删除要伸手到右栏点、复制要伸手到右栏点、
 * 挪 1 像素只能拖鼠标（拖到 1px 精度基本不可能）。键盘是这类操作最短的路。
 *
 * 这里只做一件事：**把一次 keydown 翻译成意图**，不碰文档、不碰 DOM 之外的东西。
 * 好处是"该拦什么、不该拦什么"能被单测钉死，而不是散在 handler 里的 if 里。
 *
 * 三条纪律（都是踩过的坑）：
 * - **光标在任何输入控件里时一律放行**：在文本框里按 Delete 是删字符，抢过来删元素
 *   会让人当场丢掉整个元素——这类"顺手帮倒忙"比没有快捷键更糟；
 * - **带 Alt 的组合一律放行**：macOS 的 Alt 是字符输入层（Alt+Delete 删词），
 *   而且系统/浏览器扩展常占用 Alt 组合；
 * - **Cmd/Ctrl 组合只认我们真实现的那几个**：`z`/`Shift+z` 归历史栈（另一个 effect），
 *   这里是 `d`（复制）。别的一律返回 null，让浏览器保持默认行为。
 */
export type ShortcutIntent =
  | { readonly kind: "delete" }
  | { readonly kind: "duplicate" }
  | { readonly kind: "nudge"; readonly dx: number; readonly dy: number };

/** 方向键的步长（画布像素）：1px 精调，Shift 10px 粗调 */
export const NUDGE_STEP_PX = 1;
export const NUDGE_STEP_COARSE_PX = 10;

export interface ShortcutKey {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

/**
 * 焦点是否在"会吃掉按键"的地方。
 *
 * 判 `isContentEditable` 也判 `contenteditable` 属性：前者在 jsdom 里对
 * `contentEditable="true"` 的元素不一定为真，只判一个会让测试和真机行为分叉。
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  const attr = target.getAttribute("contenteditable");
  return attr === "" || attr === "true";
}

/** `key` 归一化：大写字母与小写等价（Shift+D 与 D 都算复制意图的候选） */
function normalize(key: string): string {
  return key.length === 1 ? key.toLowerCase() : key;
}

export function shortcutIntent(key: ShortcutKey, editable: boolean): ShortcutIntent | null {
  if (editable) return null;
  if (key.altKey) return null;

  const command = key.metaKey || key.ctrlKey;
  const k = normalize(key.key);

  if (command) return k === "d" ? { kind: "duplicate" } : null;

  if (k === "Delete" || k === "Backspace") return { kind: "delete" };

  const step = key.shiftKey ? NUDGE_STEP_COARSE_PX : NUDGE_STEP_PX;
  switch (k) {
    case "ArrowLeft":
      return { kind: "nudge", dx: -step, dy: 0 };
    case "ArrowRight":
      return { kind: "nudge", dx: step, dy: 0 };
    case "ArrowUp":
      return { kind: "nudge", dx: 0, dy: -step };
    case "ArrowDown":
      return { kind: "nudge", dx: 0, dy: step };
    default:
      return null;
  }
}
