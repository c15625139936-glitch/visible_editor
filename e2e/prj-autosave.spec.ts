/**
 * PRJ-07：编辑器内已修改内容 → 停止操作 3 秒 → 状态由「保存中」变为「已保存」 → 刷新后内容一致。
 *
 * 这条是 T39 里第一条真正跑后端的主流程：写入走 saveDoc（update … eq(version, expected)），
 * 读回直接查 REST，刷新后再用同一 URL 打开比对 UI。有效期证据三处：
 *   ① 保存徽标从 pending/saving → saved；② 库里 version 恰好 +1（证明走的是条件更新，不是覆盖）；
 *   ③ 刷新后属性面板里的文字仍是我们填的值。
 *
 * 前置（本地栈，不进 CI）：supabase start + apps/editor/.env.local 三行（URL / ANON_KEY / ACCESS_TOKEN）。
 * 缺环境时整条 skip，不红。
 */
import { expect, test } from "@playwright/test";
import fs from "node:fs";
import { probeStack } from "./stack-probe.ts";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_ID = "aaaaaaaa-0000-0000-0000-000000000001";
const TEXT_ID = "t1";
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

function makeDoc(): unknown {
  return {
    version: 1,
    id: "prj07",
    title: "PRJ-07 自动保存",
    canvas: { width: 640, height: 360, background: "#FFFFFF", fps: 30 },
    scenes: [
      {
        id: "s1",
        name: "S1",
        duration: 2000,
        background: "#FFFFFF",
        audio: [],
        animations: [],
        elements: [
          {
            id: TEXT_ID,
            type: "text",
            name: "标题",
            text: "原始文本",
            transform: { x: 0.1, y: 0.2, width: 0.5, height: 0.2, rotation: 0 },
            opacity: 1,
            zIndex: 1,
            locked: false,
            timing: { start: 0, duration: 2000 },
            style: {
              fontSize: 32,
              fontFamily: "system-ui",
              fontWeight: 400,
              color: "#111111",
              align: "left",
              lineHeight: 1.4,
              letterSpacing: 0,
            },
          },
        ],
      },
    ],
  };
}

test("PRJ-07 编辑后转为已保存，刷新后内容一致", async ({ page, request }) => {
  /**
   * 先探活再跑（`T39-e`）。上面那条 `test.skip(!READY)` 只证明**配置在**，
   * 不证明**栈在**——第四十九刀收尾时我关掉 Docker 就撞上了这条：69ms 红，
   * 看着像保存链坏了，其实 54321 上什么都没有。
   */
  const stack = await probeStack(API, ANON);
  test.skip(stack.state !== "ready", stack.note);

  const headers = { apikey: ANON, Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" };

  const before = await request.get(`${API}/rest/v1/docs?select=version&project_id=eq.${PROJECT_ID}`, { headers });
  expect(before.status()).toBe(200);
  const beforeRows = (await before.json()) as Array<{ version: number }>;
  const baseVersion = beforeRows[0]?.version ?? 0;

  const seeded = await request.patch(`${API}/rest/v1/docs?project_id=eq.${PROJECT_ID}`, {
    headers: { ...headers, Prefer: "return=representation" },
    data: { version: baseVersion + 1, payload: makeDoc(), updated_at_ms: Date.now() },
  });
  expect(seeded.status(), await seeded.text()).toBe(200);
  const seedRows = (await seeded.json()) as Array<{ version: number }>;
  const seedVersion = seedRows[0]!.version;

  const badge = page.locator('[data-role="save-status"]');
  const statusText = page.locator('[data-role="save-status-text"]');

  await page.goto(`/?project=${PROJECT_ID}`);
  await expect(badge).toHaveAttribute("data-state", /idle|saved/, { timeout: 20_000 });

  const hit = page.locator(`[data-role="ui-element-hit"][data-element-id="${TEXT_ID}"]`);
  await hit.click();
  const textField = page.locator('[data-role="ui-textarea"]');
  await expect(textField).toBeVisible({ timeout: 10_000 });
  await expect(textField).toHaveValue("原始文本");

  const newText = `自动保存-${Date.now()}`;
  await textField.fill(newText);
  await textField.blur();

  await expect(badge).toHaveAttribute("data-state", "saved", { timeout: 15_000 });
  await expect(statusText).toHaveText("已保存");

  const after = await request.get(`${API}/rest/v1/docs?select=version,payload&project_id=eq.${PROJECT_ID}`, { headers });
  const afterRows = (await after.json()) as Array<{
    version: number;
    payload: { scenes?: Array<{ elements?: Array<{ id: string; text?: string }> }> };
  }>;
  expect(afterRows[0]!.version).toBe(seedVersion + 1);
  expect(afterRows[0]!.payload.scenes?.[0]?.elements?.[0]?.text).toBe(newText);

  await page.reload();
  await expect(page.locator('[data-role="save-status"]')).toHaveAttribute("data-state", /idle|saved/, { timeout: 20_000 });
  await page.locator(`[data-role="ui-element-hit"][data-element-id="${TEXT_ID}"]`).click();
  await expect(page.locator('[data-role="ui-textarea"]')).toHaveValue(newText, { timeout: 10_000 });
});
