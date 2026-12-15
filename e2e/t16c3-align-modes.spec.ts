/** T16-c3：其余 5 个对齐模式的 e2e。仍走 `?doc=` 自建三元素（同 79 的决策：不动 fixture）。
 *  基准是 **组包围盒 union**（`alignPositions` 里的 `unionOf`），不是首个/末个选中。 */
import { expect, test, type Locator, type Page } from "@playwright/test";

interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

async function screenRect(locator: Locator): Promise<ScreenRect> {
  return await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  });
}

const RAW = {
  version: 1,
  id: "doc-t16c3",
  title: "对齐 e2e",
  canvas: { width: 1280, height: 720 },
  scenes: [
    {
      id: "scene-1",
      name: "对齐",
      duration: 5000,
      elements: [
        { id: "a", type: "shape", shape: "rect", timing: { start: 0, duration: 5000 }, transform: { x: 0.1, y: 0.2, width: 0.2, height: 0.1 } },
        { id: "b", type: "shape", shape: "rect", timing: { start: 0, duration: 5000 }, transform: { x: 0.45, y: 0.4, width: 0.2, height: 0.1 } },
        { id: "c", type: "shape", shape: "rect", timing: { start: 0, duration: 5000 }, transform: { x: 0.75, y: 0.7, width: 0.2, height: 0.1 } },
      ],
    },
  ],
};

function encodeDoc(doc: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(doc));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

const URL = `/?doc=${encodeDoc(RAW)}`;
const hit = (id: string): string => '[data-role="ui-element-hit"][data-element-id="' + id + '"]';
const role = (action: string): string => '[data-role="ui-align-' + action + '"]';
const IDS = ["a", "b", "c"] as const;

async function selectThree(page: Page): Promise<void> {
  await page.goto(URL);
  const a = page.locator(hit("a"));
  await expect(a).toBeVisible();
  await a.click();
  await page.keyboard.down("Shift");
  await page.locator(hit("b")).click();
  await page.locator(hit("c")).click();
  await page.keyboard.up("Shift");
  // 多选轮廓 N-1 条：主选中不画（3 选 -> 2 条）
  await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(2);
}

async function measure(page: Page): Promise<Record<string, ScreenRect>> {
  const out: Record<string, ScreenRect> = {};
  for (const id of IDS) out[id] = await screenRect(page.locator(hit(id)));
  return out;
}

interface ModeCase {
  readonly action: string;
  readonly axis: "left" | "top";
  readonly fixed: string | null;
}

const CASES: readonly ModeCase[] = [
  { action: "hcenter", axis: "left", fixed: null },
  { action: "right", axis: "left", fixed: "c" },
  { action: "top", axis: "top", fixed: "a" },
  { action: "vcenter", axis: "top", fixed: null },
  { action: "bottom", axis: "top", fixed: "c" },
];

for (const mode of CASES) {
  test(`${mode.action}：三元素同边齐平，一次 undo 全回`, async ({ page }) => {
    await selectThree(page);
    await expect(page.locator(role(mode.action))).toBeEnabled();
    const before = await measure(page);

    await page.locator(role(mode.action)).click();
    await expect(page.locator('[data-role="ui-multi-outline"]')).toHaveCount(2);

    const after = await measure(page);
    const edges = IDS.map((id) => after[id]![mode.axis]);
    const spread = Math.max(...edges) - Math.min(...edges);
    console.log(`[T16c3] ${mode.action} ${mode.axis}: ${IDS.map((id) => `${id}=${after[id]![mode.axis].toFixed(2)}`).join(" ")} spread=${spread.toFixed(2)}`);
    expect(spread).toBeLessThanOrEqual(1.5);

    for (const id of IDS) {
      const moved = Math.abs(after[id]![mode.axis] - before[id]![mode.axis]);
      if (id === mode.fixed) expect(moved).toBeLessThanOrEqual(1.5);
      else expect(moved).toBeGreaterThan(3);
    }

    await page.keyboard.press("Control+z");
    const back = await measure(page);
    for (const id of IDS) {
      expect(Math.abs(back[id]![mode.axis] - before[id]![mode.axis])).toBeLessThanOrEqual(1.5);
    }
  });
}
