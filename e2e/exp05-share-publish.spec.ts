/**
 * EXP-05：已发布作品 —— 用**未登录**浏览器打开分享链接，直接进播放页，首帧 ≤2s（真栈）。
 *
 * 与 `T36-d`（`t36d-share-flow.spec.ts`）的分工：
 * - `T36-d` 验**语义**：活令牌播对版本、撤回后失效、`?doc=` 不许顶替令牌；
 * - 本用例验**发布形态**：一个不带任何登录态的全新上下文，能否像陌生人那样点开链接就看到画面。
 *
 * 台账里这一格长期写着"缺发布链路"，其实是过期的：令牌 + `share-resolve` + 播放页 `?s=` 早在 T37/T36-d 就有了。
 * 真正没验过的是"陌生人视角"——已有用例都在服务端插令牌后直接 `page.goto`，没有显式声明"无登录态"这层前提。
 *
 * ## 首帧 ≤2s 的口径
 * 计时从 `page.goto` 发起算起（含网络，这才是用户体感）。判据是可观测事实同时成立：
 * 1. `[data-role="scene"]` 可见且盒子非零——**这才是"画面出来了"**；
 * 2. `[data-role="player-stats"]` 里有 `scene=1/N`（N≥1）——证明 doc 是解析出来的，不是本地 fixture；
 * 3. 场景盒子宽高比 = 16:9（容差 1%）——证明它是按文档 canvas 建出来的，不是随手一块 div。
 *
 * ## 为什么不看 `<canvas>`（docs 148 的修正）
 * 初版写的是"canvas 的 width/height = 1280/720"。这是**凭空假设**：`SceneRenderer` 走的是 DOM 渲染
 * （`data-role="scene"` + 每个元素一个 `data-role="element"` 的 div），播放页里**没有** `<canvas>`，
 * 而且这个项目的 canvas 也不是 1280×720。断言一个不存在的结构，只会把"结构不存在"伪装成"页面没出来"。
 *
 * **不**断言像素非空：分享文档里若有跨域图片，画布一旦改成 canvas 渲染就会被 taint，
 * 截图像素判据在真实素材下会假红。这层留人工目视。
 *
 * ## 为什么不用 `toBeVisible`（docs 149 的修正）
 * 三次假红都出在它身上：DOM 明明渲染对了（快照里 `scene=1/1 visible=2/2` 都在），
 * `toBeVisible` 却报 `Received: undefined`。播放页是绝对定位 + `overflow:hidden` + 缩放容器，
 * "是否可见"在这个页面上是个含糊概念，而我要的其实是**盒子有面积**。
 * 改成轮询 `getBoundingClientRect()`：宽高都 > 0 才算画面出来，数字进失败信息。
 *
 * 同时不再手工 `newContext()` / `close()`：零登录态用 `test.use({ storageState: { cookies: [], origins: [] } })`
 * 声明，语义一样但不用自己收尾——`close()` 卡住会把真错误盖成"Test timeout exceeded"。
 *
 * ## 为什么先等"舞台或错误条"二者之一（docs 147 的修正）
 * 只等画面会把两种完全不同的失败混成一条：令牌解析失败（配置/数据问题）和渲染慢（性能问题）。
 * 先在一个宽窗口里等**两者之一**出现，出现错误条就直接把文案抛出来，剩下的才算"慢"。
 * 判别窗口 `DIAG_WINDOW_MS` 与 2s 判据分开——诊断窗口长了不代表判据松了。
 */
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

import { PLAYER_URL } from "./env.ts";
import { probeStack } from "./stack-probe.ts";
import { readStackEnv } from "./stack-env.ts";

const STACK = readStackEnv();
const SUPABASE_URL = STACK.url.replace(/\/+$/, "");
const SERVICE_ROLE = STACK.serviceRole;
/** seed 里的 A 账号项目 */
const PROJECT_ID = process.env["EXP05_PROJECT_ID"] ?? "aaaaaaaa-0000-0000-0000-000000000001";
/**
 * 判据阈值：从 goto 到场景可见。
 * `EXP05_BUDGET_MS` 只为**取读数**时临时放宽（冷启动首跑），放宽后要在同一台机器上再跑一次确认稳态达标——
 * 不能在放宽的值上宣布用例通过。
 */
const FIRST_FRAME_BUDGET_MS = Number(process.env["EXP05_BUDGET_MS"] ?? 2000);
/** 诊断窗口：只用来把"慢"和"报错"分开，不参与判据 */
const DIAG_WINDOW_MS = 20_000;
/** 场景盒子的宽高比容差：canvas 是作品级锁定的，分享出去不该变比例 */
const ASPECT_TOLERANCE = 0.01;

/** 页面一次采样：场景盒子的真实宽高 + 错误条文案 */
interface StageReading {
  readonly scene: { readonly width: number; readonly height: number; readonly sceneId: string } | null;
  readonly errorText: string;
}

function missingEnv(): string | null {
  if (SUPABASE_URL === "") {
    return `缺少 SUPABASE_URL：export 它，或写进 ${STACK.filePath}（取值见 docs 105）`;
  }
  if (SERVICE_ROLE === "") {
    return `缺少 SUPABASE_SERVICE_ROLE_KEY：export 它，或写进 ${STACK.filePath}（取值见 docs 105）`;
  }
  return null;
}

async function rest(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SERVICE_ROLE,
      authorization: `Bearer ${SERVICE_ROLE}`,
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
  });
}

/** 与 `createShareToken` 同一构造：两段 UUID 拼 72 字符（迁移要求 32..128） */
async function publish(): Promise<{ readonly token: string; readonly version: number }> {
  // 一项目同时只能有一条有效令牌（部分唯一索引），所以发布 = 先撤旧再插新
  const revoked = await rest(`share_tokens?project_id=eq.${PROJECT_ID}&revoked_at_ms=is.null`, {
    method: "PATCH",
    body: JSON.stringify({ revoked_at_ms: Date.now() }),
  });
  expect(revoked.status, "撤回旧令牌失败").toBe(204);

  const versions = await rest(
    `doc_versions?project_id=eq.${PROJECT_ID}&select=version&order=version.desc&limit=1`,
  );
  const body = await versions.text();
  expect(versions.status, `读 doc_versions 失败：${body}`).toBe(200);
  const version = (JSON.parse(body) as { version: number }[])[0]?.version;
  if (version === undefined) {
    throw new Error(`种子项目 ${PROJECT_ID} 还没有 doc_versions 行：先在编辑器里保存一次`);
  }

  const token = `${randomUUID()}${randomUUID()}`;
  const created = await rest("share_tokens", {
    method: "POST",
    body: JSON.stringify({ token, project_id: PROJECT_ID, doc_version: version, created_at_ms: Date.now() }),
  });
  expect(created.status, `插 share_tokens 失败：${await created.text()}`).toBe(201);
  return { token, version };
}

test.describe("EXP-05 已发布作品（真栈）", () => {
  const reason = missingEnv();
  test.skip(reason !== null, reason ?? "");

  /**
   * 零登录态：空 storageState = 没有 cookie、没有 localStorage、没有 sessionStorage。
   * 现在这套夹具不写任何请求头层面的东西，声明在这里是为了**语义显式**——
   * 读代码的人不必去猜"默认到底带不带登录态"。
   */
  test.use({ storageState: { cookies: [], origins: [] } });

  test.beforeEach(async () => {
    const probe = await probeStack(SUPABASE_URL, SERVICE_ROLE);
    test.skip(probe.state !== "ready", probe.note);
  });

  test("陌生人打开分享链接：无登录、进播放页、首帧 ≤2s", async ({ page }) => {
    const { token, version } = await publish();
    console.log(`[EXP-05] 令牌 ${token.slice(0, 8)}… 钉在 v${String(version)}`);

    const readStage = async (): Promise<StageReading> =>
      page.evaluate(() => {
        const scene = document.querySelector('[data-role="scene"]');
        const error = document.querySelector('[data-role="player-error"]');
        const errorText = error?.textContent ?? "";
        if (scene === null) return { scene: null, errorText };
        const rect = scene.getBoundingClientRect();
        return {
          scene: {
            width: rect.width,
            height: rect.height,
            sceneId: scene.getAttribute("data-scene-id") ?? "",
          },
          errorText,
        };
      });

    const startedAt = Date.now();
    await page.goto(`${PLAYER_URL}/?s=${token}`, { waitUntil: "domcontentloaded" });

    // 轮询到"画面出来"为止：场景盒子有面积，或者错误条有文案（后者立刻失败并带上原文）
    let reading = await readStage();
    while (
      reading.errorText === "" &&
      (reading.scene === null || reading.scene.width <= 0 || reading.scene.height <= 0) &&
      Date.now() - startedAt < DIAG_WINDOW_MS
    ) {
      await page.waitForTimeout(50);
      reading = await readStage();
    }
    const elapsed = Date.now() - startedAt;

    expect(reading.errorText, "播放页直接报错了（不是慢，先看这句）").toBe("");
    expect(reading.scene, `等了 ${String(elapsed)}ms 场景容器仍不存在`).not.toBeNull();
    const scene = reading.scene;
    if (scene === null) return;

    console.log(`[EXP-05] 场景盒子 ${String(Math.round(scene.width))}×${String(Math.round(scene.height))}`);

    // 盒子非零：画面真的建出来了（不是空壳）
    expect(scene.width, "场景宽度为 0").toBeGreaterThan(0);
    expect(scene.height, "场景高度为 0").toBeGreaterThan(0);

    // 宽高比 = 16:9：按文档 canvas 建立，不是随手一块 div
    const aspect = scene.width / scene.height;
    expect(
      Math.abs(aspect - 16 / 9),
      `场景宽高比 ${String(aspect.toFixed(4))} 不是 16:9：${String(scene.width)}×${String(scene.height)}`,
    ).toBeLessThan(ASPECT_TOLERANCE);

    // 场景 id 非空：对应文档里的真场景
    expect(scene.sceneId, "场景没有 data-scene-id").not.toBe("");

    // stats 已按文档算出场景数：证明 doc 来自令牌解析，不是本地 fixture
    const stats = await page.locator('[data-role="player-stats"]').innerText();
    expect(stats).toMatch(/scene=1\/\d+/u);
    expect(stats).toMatch(/visible=\d+\/[1-9]\d*/u);

    console.log(`[EXP-05] 首帧就绪 ${String(elapsed)}ms（预算 ${String(FIRST_FRAME_BUDGET_MS)}ms）`);
    expect(elapsed, `首帧 ${String(elapsed)}ms 超预算 ${String(FIRST_FRAME_BUDGET_MS)}ms`).toBeLessThanOrEqual(
      FIRST_FRAME_BUDGET_MS,
    );

    // 没有任何登录入口，且没有被重定向去要权限
    expect(await page.locator('[data-role="login"], [data-role="signin"]').count()).toBe(0);
    expect(new URL(page.url()).pathname).not.toContain("login");
    // 依然停在 ?s= 上（令牌没被 ?doc= 之类顶掉）
    expect(new URL(page.url()).searchParams.get("s")).toBe(token);
  });
});
