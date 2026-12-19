# 156 · `T39-c4` 首跑通过（9.4s）+ 把读数打到 stdout

- 日期：2026-12-19
- 补丁：`patches/156/t39c4c-readout-log.patch`（1 文件，+15/−12；打在 151 + 152 + 154 + 155 之上）
- `@repo/e2e` typecheck 通过

## 1 · 首跑结果

打完 155（`page.route` 喂素材 + 先等"舞台 or 错误条"）之后：

```
✓ 1 [chromium] › exp-export.spec.ts  EXP-01 导出 12s 含音频作品：分辨率 / 帧率 / 时长 + 音画偏差 ≤80ms (9.4s)
1 passed (10.2s)
```

三层判据（容器 / 时间轴 / 内容）加上 `audio=on:N` 全过。12s / 1080p 含音轨的导出 + 三次 ffprobe/ffmpeg
解码在 10 秒内跑完，e2e 预算没有变紧。

## 2 · 一个判据设计上的漏洞：绿了，但数字不见了

读数原来只写 `testInfo.attach(...)`。而 Playwright 在**全部通过**时会把 `test-results/` 收掉，
于是 `cat test-results/*/exp01-readout.txt` 报 `no matches found` —— 测试是绿的，
但**差值多少毫秒一个都没留下**。

这正是本项目反复强调的那条纪律的反面：判据要断言数字，那么**数字必须留给下一个人看**。
所以在 `attach` 之外再 `console.log` 一份，`--reporter=list` 就会把四行读数打在终端：

```
[EXP-01 读数]
容器: 12.000000s / 视频 1920×1080 @30.00fps / 音频 opus start=0.000000
音频块: 600（20ms/块）
时间轴: 500ms:… | 2500ms:… | 4500ms:… | 6500ms:… | 10500ms:…
内容: 1000ms→…ms | 3000ms→…ms | 5000ms→…ms | 7000ms→…ms | 9000ms→…ms | 11000ms→…ms
```

`attach` 保留（失败时仍在 `test-results/` 里，`show-trace` 也能看到），只是不再作为唯一出口。

## 3 · 下一刀

重跑一次抓那四行数字，写进 157 并把 `T39-c4` 置 merged。判据没变、代码没变，只补读数采集。
