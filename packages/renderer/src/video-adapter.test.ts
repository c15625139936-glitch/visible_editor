/**
 * DOM 视频适配器用例（T21-fix / CHG-037 · F3）。
 *
 * 环境是 Node，仓库不给 renderer 测试引 jsdom（见 Inspector.test 同一条纪律）。
 * 这里用一个鸭子类型的假 `<video>` 记录调用次数，配合 vi.stubGlobal("document") 来断言：
 * - 传入已有元素时**绝不新建**（createElement 调用数 = 0），且接管的是同一个对象；
 * - dispose 对宿主元素只解绑事件，**不清 src / 不 load / 不 pause**（CHG-037 D4）；
 * - 自建元素才走完整拆除。
 */
import { describe, expect, it, vi } from "vitest";
import { createDomVideo } from "./video-adapter";

interface FakeCalls {
  setAttribute: string[];
  removeAttribute: string[];
  load: number;
  pause: number;
  add: number;
  remove: number;
}

/** 只实现适配器会用到的那几个 HTMLVideoElement 成员，多余的一律不写。 */
function makeFakeElement(): { el: HTMLVideoElement; calls: FakeCalls } {
  const calls: FakeCalls = {
    setAttribute: [],
    removeAttribute: [],
    load: 0,
    pause: 0,
    add: 0,
    remove: 0,
  };
  let currentTime = 0;
  const host: Pick<
    HTMLVideoElement,
    "src" | "readyState" | "duration" | "paused" | "currentTime"
  > & {
    play(): Promise<void>;
    pause(): void;
    load(): void;
    setAttribute(qualifiedName: string, value: string): void;
    removeAttribute(qualifiedName: string): void;
    addEventListener(type: string, listener: () => void): void;
    removeEventListener(type: string, listener: () => void): void;
  } = {
    src: "",
    readyState: 4,
    duration: 10,
    paused: true,
    get currentTime(): number {
      return currentTime;
    },
    set currentTime(value: number) {
      currentTime = value;
    },
    play: () => Promise.resolve(),
    pause: () => {
      calls.pause += 1;
    },
    load: () => {
      calls.load += 1;
    },
    setAttribute: (name, value) => {
      calls.setAttribute.push(name);
      if (name === "src") host.src = value;
    },
    removeAttribute: (name) => {
      calls.removeAttribute.push(name);
    },
    addEventListener: () => {
      calls.add += 1;
    },
    removeEventListener: () => {
      calls.remove += 1;
    },
  };
  return { el: host as unknown as HTMLVideoElement, calls };
}

describe("createDomVideo 归属语义（CHG-037 D4）", () => {
  it("F3：传入宿主元素时不新建，dispose 只解绑事件、不清宿主 src", () => {
    const createElement = vi.fn(() => {
      throw new Error("接管已有元素时不应 createElement");
    });
    vi.stubGlobal("document", { createElement });

    const { el, calls } = makeFakeElement();
    const adapter = createDomVideo(el);

    expect(adapter.element).toBe(el); // 同一个对象（画面里 = 池 seek 的那个）
    expect(createElement).not.toHaveBeenCalled(); // new 调用次数 = 0

    // 注册一个监听，dispose 应把它解绑
    adapter.on("seeked", () => undefined);
    expect(calls.add).toBe(1);

    adapter.dispose();

    expect(calls.remove).toBe(1); // 解绑我们加的事件
    expect(calls.removeAttribute).toEqual([]); // 绝不清空宿主 src
    expect(calls.load).toBe(0); // 不 load 别人的元素
    expect(calls.pause).toBe(0); // 不 pause 别人的元素

    vi.unstubAllGlobals();
  });

  it("自建元素时 dispose 才走 pause → removeAttribute(src) → load", () => {
    const { el, calls } = makeFakeElement();
    vi.stubGlobal("document", { createElement: () => el });

    const adapter = createDomVideo();
    expect(adapter.element).toBe(el);

    adapter.dispose();

    expect(calls.pause).toBe(1);
    expect(calls.removeAttribute).toContain("src");
    expect(calls.load).toBe(1);

    vi.unstubAllGlobals();
  });
});
