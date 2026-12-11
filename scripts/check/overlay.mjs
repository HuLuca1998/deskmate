#!/usr/bin/env node
/**
 * 硬规矩 3（docs/rules/05-electron.md §2）：盖满整屏的覆盖窗口永远点击穿透、不抢焦点。这条来自一次桌面卡死的事故，
 * 窗口属性只在 Electron 里才生效，无头自查验不到，所以在这里按源码守：
 *   1. 覆盖窗口只有一个造法（windows/overlay-window.ts）：建时 focusable: false、setIgnoreMouseEvents(true)，
 *      露出来只用 showInactive；文件里不许出现把穿透关掉、抢焦点的写法
 *   2. 舞台（stage-window.ts）和拖组件的影子层（desk-windows.ts）都经它造，不自己 new BrowserWindow
 *   3. 舞台卡住有看门狗（modules/stage/service.ts 的 STAGE_WATCHDOG_MS），到时自动收
 */
import { read, report } from "./repo.mjs";

const OVERLAY = "server/src/windows/overlay-window.ts";
const errors = [];
const src = read(OVERLAY);
const must = (file, text, why) => {
  if (!read(file).includes(text)) errors.push(`${file}: 少了 ${text}——${why}`);
};
const mustNot = (file, re, why) => {
  const hit = read(file).match(re);
  if (hit) errors.push(`${file}: 出现了 ${hit[0]}——${why}`);
};

must(OVERLAY, "focusable: false", "覆盖窗口不许抢焦点");
must(OVERLAY, "setIgnoreMouseEvents(true)", "覆盖窗口建好就要点击穿透");
mustNot(OVERLAY, /setIgnoreMouseEvents\(\s*false/, "覆盖窗口永远不收点击");
mustNot(OVERLAY, /focusable:\s*true|\.focus\(|\.show\(\)|setFocusable\(\s*true/, "覆盖窗口不抢焦点，露出来只用 showInactive");
if (!/showInactive\(\)/.test(src)) errors.push(`${OVERLAY}: 露出来要用 showInactive()`);

must("server/src/windows/stage-window.ts", "createOverlayWindow(", "舞台要经 overlay-window 造");
mustNot("server/src/windows/stage-window.ts", /new BrowserWindow/, "舞台不自己造窗口");
must("server/src/windows/desk-windows.ts", 'createOverlayWindow("drag"', "影子层要经 overlay-window 造");
must("server/src/modules/stage/service.ts", "setTimeout(() => this.settle(), STAGE_WATCHDOG_MS)", "舞台卡住要有看门狗兜底");

report("覆盖窗口检查", errors, "覆盖窗口检查通过：只有一个造法，建时穿透、不抢焦点，舞台有看门狗");
process.exit(errors.length ? 1 : 0);
