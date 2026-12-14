/**
 * TML-03：暂停态把播放头从 S1 拖到 S3 —— 画布实时切场景、左栏/顶栏同步。
 *
 * 这条是 T39 里唯一需要"补产品链路"的用例：改动前 `apps/editor` 连 playheadMs 都没有，
 * Timeline 只按 prop 画一条竖线（文件头写着"播放头拖动归 T29"，实际没做）。
 * 现在 ruler 的指针事件 → pxToMs → provider.seekTo → selectScene，画布与左栏同源于 selectedSceneId，
 * 所以"轴上一套、画布一套"在结构上不可能发生。
 */
import { expect, test } from "@playwright/test";

const SCENE_MS = 3000;
const SCENE_COUNT = 3;

function encodeDoc(doc: unknown): string {
  return Buffer.from(JSON.stringify(doc), "utf8").toString("base64url");
}

function makeDoc(): unknown {
  const names = ["场景一", "场景二", "场景三"];
  return {
    version: 1,
    id: "tml03",
    title: "TML-03 播放头跨场景",
    canvas: { width: 640, height: 360, background: "#FFFFFF", fps: 30 },
    scenes: names.map((name, index) => ({
      id: `s${String(index)}`,
      name: `S${String(index + 1)}`,
      duration: SCENE_MS,
      background: "#FFFFFF",
      audio: [],
      animations: [],
      elements: [
        {
          id: `t${String(index)}`,
          type: "text",
          name,
          text: name,
          transform: { x: 0.1, y: 0.35, width: 0.6, height: 0.25, rotation: 0 },
          opacity: 1,
          zIndex: 1,
          locked: false,
          timing: { start: 0, duration: SCENE_MS },
          style: {
            fontSize: 40,
            fontFamily: "system-ui",
            fontWeight: 400,
            color: "#111111",
            align: "left",
            lineHeight: 1.4,
            letterSpacing: 0,
          },
        },
      ],
    })),
  };
}

test("TML-03 拖播放头跨两个场景，画布与顶栏同步切换", async ({ page }) => {
  await page.goto(`/?doc=${encodeDoc(makeDoc())}`);

  await expect(page.getByText("当前场景：S1")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-role="ui-element-layer"]')).toContainText("场景一");

  const ruler = page.locator('[data-role="timeline-ruler"]');
  const box = await ruler.boundingBox();
  expect(box, "ruler 必须有可测的几何").not.toBeNull();
  const top = (box?.y ?? 0) + (box?.height ?? 0) / 2;

  await page.mouse.move((box?.x ?? 0) + 8, top);
  await page.mouse.down();
  await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) - 6, top, { steps: 10 });
  await page.mouse.up();

  await expect(page.getByText("当前场景：S3")).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-role="ui-element-layer"]')).toContainText("场景三");
  await expect(page.locator('[data-role="ui-element-layer"]')).not.toContainText("场景一");

  const playheadLeft = await page
    .locator('[data-role="timeline-playhead"]')
    .evaluate((element) => Number.parseFloat((element as HTMLElement).style.left));
  expect(playheadLeft).toBeGreaterThan((box?.width ?? 0) * 0.4);
});
