import type { BrowserWindow } from "electron";
import type { SettingsService } from "../modules/settings/service.ts";
import type { UiService } from "../modules/ui/service.ts";
import { START_PROBE, STOP_PROBE } from "./chat-real.ts";

/**
 * 自查 --only=split：分屏出来的单独面板能关（product.md 第 59 条 2026-12-07）。
 * 菜单里点开 MCP、把页签拖到右边分成「首页 | MCP」两组，深浅主题各截一张（两组右端各一个叉）；
 * 点右边那组的叉、量淡出那段的帧，看关完只剩首页、叉没了；再分一次屏，走两遍 ⌘W（ui.closePanel）：
 * 第一遍关掉当前面板，第二遍只剩最后一个，客户端窗口收起。
 */

type Shot = (name: string, from?: BrowserWindow) => Promise<void>;

// 像手动分屏一样：菜单里点开 MCP（叠在首页那组里），再把 MCP 页签拖到这一组的右边缘（dockview 走 HTML 拖放）
const SPLIT = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const btn = [...document.querySelectorAll("[data-menu-pane] button[aria-label]")].find((b) => b.getAttribute("aria-label") === "MCP");
  if (!btn) return "no menu item";
  btn.click();
  await sleep(600);
  const tab = [...document.querySelectorAll(".dv-tab")].find((t) => t.textContent.includes("MCP"));
  if (!tab) return "no tab";
  const dt = new DataTransfer();
  const fire = (el, type, x, y) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y }));
  const t = tab.getBoundingClientRect();
  fire(tab, "dragstart", t.x + 5, t.y + 5);
  await sleep(50);
  const r = tab.closest(".dv-groupview").querySelector(".dv-content-container").getBoundingClientRect();
  const x = r.right - 20, y = r.top + r.height / 2;
  for (const type of ["dragenter", "dragover", "dragover", "drop"]) {
    fire(document.elementFromPoint(x, y), type, x, y);
    await sleep(40);
  }
  fire(tab, "dragend", x, y);
  await sleep(600);
  return "ok";
})()`;

// 内容组有几个、右端的叉有几个
const COUNT = `(() => ({
  groups: [...document.querySelectorAll(".dv-groupview")].filter((g) => !g.hasAttribute("data-menu") && g.getBoundingClientRect().width > 0).length,
  closes: document.querySelectorAll(".dm-group-close").length,
  menu: Math.round(document.querySelector(".dv-groupview[data-menu]")?.getBoundingClientRect().width ?? 0),
}))()`;

export async function runSplitCheck(
  win: BrowserWindow,
  services: { settings: SettingsService; ui: UiService },
  shot: Shot,
  wait: (ms: number) => Promise<unknown>,
): Promise<void> {
  const split = async (label: string): Promise<void> => {
    const r = await win.webContents.executeJavaScript(SPLIT);
    const c = await win.webContents.executeJavaScript(COUNT);
    console.log(`SPLIT ${label}: ${r} ${JSON.stringify(c)}`);
  };

  await wait(1500);
  await split("mouse");
  for (const mode of ["dark", "light"] as const) {
    services.settings.patch({ appearance: { palette: "graphite", mode } });
    await wait(900);
    await shot(`split-graphite-${mode}`);
  }

  // 点右边那组的叉，量那一段的帧
  await win.webContents.executeJavaScript(START_PROBE);
  await win.webContents.executeJavaScript(
    `(() => { const b = [...document.querySelectorAll(".dm-group-close")].at(-1); b?.click(); return Boolean(b); })()`,
  );
  await wait(700);
  const frames = await win.webContents.executeJavaScript(STOP_PROBE);
  console.log(`FRAMES ${JSON.stringify({ label: "split-close", ...frames })}`);
  console.log(
    `SPLIT after click: ${JSON.stringify(await win.webContents.executeJavaScript(COUNT))}`,
  );
  await shot("split-closed-light");

  // ⌘W：应用菜单发的就是 ui.closePanel
  await split("cmdw");
  services.ui.closePanel();
  await wait(800);
  if (win.isDestroyed()) return;
  console.log(
    `SPLIT after cmdW#1: ${JSON.stringify(await win.webContents.executeJavaScript(COUNT))} visible=${win.isDestroyed() ? "destroyed" : win.isVisible()}`,
  );
  services.ui.closePanel();
  await wait(1500);
  console.log(
    `SPLIT after cmdW#2: visible=${win.isDestroyed() ? "destroyed" : win.isVisible()}`,
  );
}
