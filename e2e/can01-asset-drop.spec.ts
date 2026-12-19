/**
 * CAN-01：从素材库拖一张 3000×2000 图片进画布 —— 等比缩进 80% 框、保持 3:2、不拉伸。
 *
 * 判据三层，全部读真数字：
 *   ① 命中层几何：画布 640×360 + 3000×2000 图 → 432×288，居中留 104 / 36；
 *   ② 不拉伸：`width / height` 恰是 3/2（差 1e-6 都不放过）；
 *   ③ 落库：图片元素写进 doc（`fit=contain`、`timing` 覆盖整场），不是只画在屏幕上。
 *
 * 素材从哪来：库里直插一行 `assets`（`ready_at_ms` 非空、宽高 3000×2000），Storage 里
 * **没有**对应对象——图片会 404，但几何判据不依赖像素，命中层是独立 DOM。走这条路是因为
 * 上传入口虽然收了 `image/*`，但 e2e 不该依赖"先传一个文件"这条更长的链。
 *
 * `storage_path` 只能等于 `{project_id}/{id}/{file_name}`：`0001_init.sql` 的
 * `assets_path_consistent` 是 check 约束，拼错一个字符就是 400。
 *
 * 前置：本地 supabase 栈起着 + `apps/editor/.env.local` 三行（URL / ANON_KEY / ACCESS_TOKEN）。
 * 缺环境整条 skip，不红。
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { probeStack } from "./stack-probe.ts";

const PROJECT_ID = "aaaaaaaa-0000-0000-0000-000000000001";
const IMAGE_W = 3000;
const IMAGE_H = 2000;
const CANVAS_W = 640;
const CANVAS_H = 360;
/**
 * 80% 框 = 512×288 px；3000×2000 按高适配 scale = 288/2000 = 0.144 →
 * 432×288，居中后 left = (640−432)/2 = 104，top = (360−288)/2 = 36。
 */
const EXPECT_W = 432;
const EXPECT_H = 288;
const EXPECT_LEFT = 104;
const EXPECT_TOP = 36;
const HIT = '[data-role="ui-element-hit"]';
const ASSET_DRAG_TYPE = "application/x-visual-editor-asset";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENV_PATH = path.resolve(HERE, "../apps/editor/.env.local");

function readEnv(): Record<string, string> {
  if (!fs.existsSync(ENV_PATH)) return {};
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(ENV_PATH, "utf8").split("\n")) {
    const hit = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/);
    if (hit !== null) out[hit[1]!] = (hit[2] ?? "").trim();
  }
  return out;
}

const env = readEnv();
const API = env["VITE_SUPABASE_URL"] ?? "";
const ANON = env["VITE_SUPABASE_ANON_KEY"] ?? "";
const TOKEN = env["VITE_SUPABASE_ACCESS_TOKEN"] ?? "";
const READY = API !== "" && ANON !== "" && TOKEN !== "";

test.skip(!READY, "需要本地 supabase 栈与 apps/editor/.env.local（URL / ANON_KEY / ACCESS_TOKEN）");
test.setTimeout(120_000);

/**
 * 阶段日志：Playwright 的"测试超时"只告诉你 120 秒到了，不告诉你是哪一步没回来。
 * 每一段开头打一行，超时时最后一行就是卡住的位置（首跑就是靠猜才定位到 `dragTo`）。
 */
let stageStart = Date.now();
function stage(name: string): void {
  const now = Date.now();
  console.log(`[CAN-01] stage=${name} +${String(now - stageStart)}ms`);
  stageStart = now;
}

/** 空场景文档：画布 640×360，0 个元素 —— 拖进来之后命中层恰好 1 个，数得准 */
function emptyDoc(): unknown {
  return {
    version: 1,
    id: "can01",
    title: "CAN-01 画布尺寸对照",
    canvas: { width: CANVAS_W, height: CANVAS_H, background: "#FFFFFF", fps: 30 },
    scenes: [
      { id: "s1", name: "S1", duration: 3000, background: "#FFFFFF", audio: [], animations: [], elements: [] },
    ],
  };
}

type Payload = {
  scenes?: Array<{
    elements?: Array<{
      type?: string;
      fit?: string;
      src?: string;
      transform?: { x: number; y: number; width: number; height: number };
      timing?: { start: number; duration: number };
    }>;
  }>;
};

test("CAN-01 拖入 3000×2000 图片：等比缩放不超画布、3:2 不拉伸", async ({ page, request }) => {
  const stack = await probeStack(API, ANON);
  test.skip(stack.state !== "ready", stack.note);

  const headers = { apikey: ANON, Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" };
  const assetId = randomUUID();
  const fileName = "can01-3000x2000.png";
  const storagePath = `${PROJECT_ID}/${assetId}/${fileName}`;

  try {
    // ---- 布置现场：先种一份空文档，再插一行 3000×2000 的图片素材 ----
    const before = await request.get(`${API}/rest/v1/docs?select=version&project_id=eq.${PROJECT_ID}`, { headers });
    expect(before.status()).toBe(200);
    const baseVersion = ((await before.json()) as Array<{ version: number }>)[0]?.version ?? 0;

    const seeded = await request.patch(`${API}/rest/v1/docs?project_id=eq.${PROJECT_ID}`, {
      headers: { ...headers, Prefer: "return=representation" },
      data: { version: baseVersion + 1, payload: emptyDoc(), updated_at_ms: Date.now() },
    });
    expect(seeded.status(), await seeded.text()).toBe(200);
    const seedVersion = ((await seeded.json()) as Array<{ version: number }>)[0]?.version ?? 0;

    const inserted = await request.post(`${API}/rest/v1/assets`, {
      headers: { ...headers, Prefer: "return=representation" },
      data: {
        id: assetId,
        project_id: PROJECT_ID,
        file_name: fileName,
        mime: "image/png",
        size_bytes: 2_400_000,
        width: IMAGE_W,
        height: IMAGE_H,
        duration_ms: null,
        storage_path: storagePath,
        created_at_ms: Date.now(),
        ready_at_ms: Date.now(),
      },
    });
    const insertBody = await inserted.text();
    expect(inserted.status(), `插入 assets 失败（${String(inserted.status())}）：${insertBody}`).toBe(201);

    // ---- 打开编辑器，拉出素材库 ----
    stage("goto");
    await page.goto(`/?project=${PROJECT_ID}`, { timeout: 30_000 });
    await expect(page.locator('[data-role="save-status"]')).toHaveAttribute("data-state", /idle|saved/, {
      timeout: 20_000,
    });
    stage("panel-open");
    await page.locator('[data-role="assets-open"]').click({ timeout: 15_000 });
    const row = page.locator(`[data-role="asset-row"][data-asset-id="${assetId}"]`);
    await expect(row).toBeVisible({ timeout: 15_000 });
    expect(await row.getAttribute("data-asset-kind")).toBe("image");
    expect(await row.getAttribute("draggable")).toBe("true");
    // 副标题要给出像素尺寸：拖之前用户得能判断这张图有多大
    await expect(row).toContainText("3000×2000");

    // ---- 拖 ----
    stage("drag-start");
    const canvas = page.locator('[data-role="editor-canvasarea"]');
    /**
     * `force: true` 是**必须**的，不是图省事：素材库是 `fixed inset:0` 的模态浮层，画布在
     * 它下面。Playwright 的可操作性检查会在拖动**之前**问"落点上最上层元素是不是画布"，
     * 而遮罩此时还没穿透（穿透发生在 `dragstart` 之后），于是它一直重试到用例超时——
     * 首跑 2.0m 卡死就是这个，产品没坏，判据的问法不对。
     * `force` 跳过这一步，手势本身仍是真鼠标：mousedown → dragstart（我们的处理器这时才把
     * 遮罩设成穿透）→ 移动 → drop。
     */
    try {
      await row.dragTo(canvas, { force: true, timeout: 20_000 });
    } catch (error) {
      console.log(`[CAN-01] dragTo 抛错：${String(error)}`);
    }
    await page.waitForTimeout(300);
    // 拖拽手势在某些无头/远程环境里不会产出原生 drop（没有真实鼠标），
    // 于是补一条同 DOM 路径的合成拖放：dragstart 仍由卡片自己写载荷，drop 仍由画布处理。
    if ((await page.locator(HIT).count()) === 0) {
      stage("fallback-synthetic");
      console.log("[CAN-01] dragTo 没触发 drop，改用合成 DataTransfer 走同一条 DOM 路径");
      await page.evaluate((mime) => {
        const source = document.querySelector('[data-role="asset-row"][data-asset-kind="image"]');
        const target = document.querySelector('[data-role="editor-canvasarea"]');
        if (source === null || target === null) throw new Error("找不到素材卡片或画布区");
        const dt = new DataTransfer();
        source.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }));
        target.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
        target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
        if (dt.getData(mime) === "") throw new Error("拖动载荷为空：卡片没有写自定义 MIME");
      }, ASSET_DRAG_TYPE);
    }

    // ---- ① 几何：命中层 1 个、432×288、左上 104/36 ----
    stage("assert-geometry");
    await expect(page.locator(HIT)).toHaveCount(1, { timeout: 10_000 });
    const box = await page.locator(HIT).first().evaluate((node) => {
      const el = node as HTMLElement;
      return {
        width: Number.parseFloat(el.style.width),
        height: Number.parseFloat(el.style.height),
        left: Number.parseFloat(el.style.left),
        top: Number.parseFloat(el.style.top),
      };
    });
    console.log(
      `[CAN-01 读数] 命中层 ${String(box.width)}×${String(box.height)} @ (${String(box.left)}, ${String(box.top)})，画布 ${String(CANVAS_W)}×${String(CANVAS_H)}`,
    );
    expect(box.width).toBeCloseTo(EXPECT_W, 1);
    expect(box.height).toBeCloseTo(EXPECT_H, 1);
    expect(box.left).toBeCloseTo(EXPECT_LEFT, 1);
    expect(box.top).toBeCloseTo(EXPECT_TOP, 1);
    expect(box.width).toBeLessThanOrEqual(CANVAS_W);
    expect(box.height).toBeLessThanOrEqual(CANVAS_H);

    // ---- ② 不拉伸：3:2 是硬约束 ----
    expect(box.width / box.height).toBeCloseTo(3 / 2, 6);

    // ---- ③ 落库：doc 里多了一个 image 元素，宽高比仍是 3:2 ----
    stage("assert-persisted");
    await expect(page.locator('[data-role="save-status"]')).toHaveAttribute("data-state", "saved", {
      timeout: 20_000,
    });
    const after = await request.get(`${API}/rest/v1/docs?select=version,payload&project_id=eq.${PROJECT_ID}`, {
      headers,
    });
    expect(after.status()).toBe(200);
    const rows = (await after.json()) as Array<{ version: number; payload: Payload }>;
    expect(rows[0]?.version).toBe(seedVersion + 1);
    const elements = rows[0]?.payload.scenes?.[0]?.elements ?? [];
    expect(elements).toHaveLength(1);
    const image = elements[0]!;
    expect(image.type).toBe("image");
    expect(image.fit).toBe("contain");
    const t = image.transform!;
    // 归一化口径：宽高都按画布**宽**除（geometry.ts 的 toPixelRect），所以 px 比例 == transform 比例
    expect(t.height / t.width).toBeCloseTo(IMAGE_H / IMAGE_W, 6);
    expect(t.width).toBeLessThanOrEqual(1);
    expect(t.height).toBeLessThanOrEqual(1);
    expect(t.width).toBeCloseTo(EXPECT_W / CANVAS_W, 6);
    expect(t.height).toBeCloseTo(EXPECT_H / CANVAS_W, 6);
    expect(image.timing?.duration).toBe(3000);
    console.log(
      `[CAN-01 读数] doc.transform w=${t.width.toFixed(6)} h=${t.height.toFixed(6)} → h/w=${(t.height / t.width).toFixed(6)}（3:2 = ${(IMAGE_H / IMAGE_W).toFixed(6)}）`,
    );
  } finally {
    // 素材行清掉：doc 里那条引用会变成死链，但下次跑会重新种文档，不会累积
    await request.delete(`${API}/rest/v1/assets?id=eq.${assetId}`, { headers }).catch(() => undefined);
  }
});
