#!/usr/bin/env node
// T32 B12 端到端抽帧配对检查（22 派发书 §18.6）
// 零 npm 依赖：只 shell out 到 ffmpeg（抽取一律走 rawvideo rgb24，在 node 里逐字节比）
// 用法：
//   node b12-frame-pairing.mjs --webm out.webm --src1500 src-t1500.png --src9967 src-t9967.png [--dir tmp/t32-stage-c]
// 退出码：0 = 四条判据全过；1 = 有判据不过；2 = 环境/参数错误（不许把 2 当 0 读）

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, cur, i, arr) => {
    if (cur.startsWith("--")) acc.push([cur.slice(2), arr[i + 1]]);
    return acc;
  }, [])
);

const need = ["webm", "src1500", "src9967"];
for (const k of need) if (!args[k]) {
  console.error(`missing --${k}`);
  process.exit(2);
}
const dir = args.dir ?? ".";
mkdirSync(dir, { recursive: true });

const THRESHOLD_ABS = 5.0;      // B12.1 / B12.3：over16 ≤ 5%
const THRESHOLD_RATIO = 3.0;    // B12.2b：交叉配对 ≥ 3×
const OVER16 = 16;              // 每通道差 >16 记一像素
const ARGMIN_WIN = [43, 44, 45, 46, 47];
const ARGMIN_EXPECT = 45;

function sh(bin, argv) {
  try { return execFileSync(bin, argv, { maxBuffer: 1 << 28 }); }
  catch (e) {
    console.error(`[ffmpeg] ${bin} ${argv.join(" ")}\n${e.stderr?.toString() ?? e.message}`);
    process.exit(2);
  }
}

// 抽帧：固定形态，色彩矩阵显式写 bt709（否则 libswscale 回落 BT.601，会假红）
function extractFrame(n) {
  const raw = join(dir, `b12-f${n}.raw`);
  sh("ffmpeg", [
    "-v", "error", "-i", args.webm,
    "-vf", `select=eq(n\\,${n}),scale=in_color_matrix=bt709`,
    "-fps_mode", "passthrough",
    "-pix_fmt", "rgb24", "-f", "rawvideo", "-y", raw,
  ]);
  return { raw, size: readFileSync(raw).length };
}

function pngToRaw(p, tag) {
  const raw = join(dir, `b12-src-${tag}.raw`);
  sh("ffmpeg", ["-v", "error", "-i", p, "-pix_fmt", "rgb24", "-f", "rawvideo", "-y", raw]);
  return readFileSync(raw);
}

function metrics(a, b) {
  if (a.length !== b.length) {
    console.error(`size mismatch ${a.length} vs ${b.length}`);
    process.exit(2);
  }
  let over = 0, sumAbs = 0, maxD = 0;
  for (let i = 0; i < a.length; i += 3) {
    let pixelOver = false;
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(a[i + c] - b[i + c]);
      sumAbs += d;
      if (d > maxD) maxD = d;
      if (d > OVER16) pixelOver = true;
    }
    if (pixelOver) over++;
  }
  const px = a.length / 3;
  return { over16: (over / px) * 100, meanAbs: sumAbs / a.length, max: maxD, px };
}

const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");

const src1500 = pngToRaw(args.src1500, "t1500");
const src9967 = pngToRaw(args.src9967, "t9967");

console.log(`webm sha256: ${sha(args.webm)}`);
console.log(`src px: t1500=${src1500.length / 3} t9967=${src9967.length / 3}`);

const results = {};
for (const n of ARGMIN_WIN) {
  const f = extractFrame(n);
  const fr = readFileSync(f.raw);
  const m = metrics(fr, src1500);
  results[n] = m;
  console.log(`n=${n}  t=${Math.ceil(n * 1000 / 30)}ms  over16=${m.over16.toFixed(4)}%  meanAbs=${m.meanAbs.toFixed(4)}  max=${m.max}`);
}

const f299 = readFileSync(extractFrame(299).raw);
const m299 = metrics(f299, src9967);
const c45 = metrics(readFileSync(join(dir, "b12-f45.raw")), src9967);
const c299 = metrics(f299, src1500);
console.log(`\nB12.1 over16(f45, src@1500)   = ${results[45].over16.toFixed(4)}%`);
console.log(`B12.3 over16(f299, src@9967)  = ${m299.over16.toFixed(4)}%`);
console.log(`cross f45->src@9967 = ${c45.over16.toFixed(4)}%  (${(c45.over16 / results[45].over16).toFixed(2)}x)`);
console.log(`cross f299->src@1500 = ${c299.over16.toFixed(4)}%  (${(c299.over16 / m299.over16).toFixed(2)}x)`);

const argmin = ARGMIN_WIN.reduce((best, n) => (results[n].over16 < results[best].over16 ? n : best), ARGMIN_WIN[0]);

const checks = [
  ["B12.1  over16(f45,src@1500) ≤ 5%", results[45].over16 <= THRESHOLD_ABS],
  ["B12.3  over16(f299,src@9967) ≤ 5%", m299.over16 <= THRESHOLD_ABS],
  [`B12.2a argmin === ${ARGMIN_EXPECT} (实测 ${argmin})`, argmin === ARGMIN_EXPECT],
  [`B12.2b cross ≥ ${THRESHOLD_RATIO}x (f45 ${(c45.over16 / results[45].over16).toFixed(2)}x / f299 ${(c299.over16 / m299.over16).toFixed(2)}x)`,
    c45.over16 >= THRESHOLD_RATIO * results[45].over16 && c299.over16 >= THRESHOLD_RATIO * m299.over16],
];

console.log("\n—— 判据 ——");
let pass = true;
for (const [label, ok] of checks) { console.log(`${label}: ${ok ? "通过" : "不通过"}`); if (!ok) pass = false; }
console.log(`B12.2c over16(f44)/over16(f45) = ${(results[44].over16 / results[45].over16).toFixed(3)}x（只记录，不进判据）`);
console.log(`status: ${pass ? "PASS" : "FAIL"}`);
process.exit(pass ? 0 : 1);
