import fs from "node:fs";
import path from "node:path";
import type { BrowserWindow } from "electron";
import type { UiCommand } from "../contract/ipc.ts";
import type { MenuMode } from "../contract/settings.ts";
import type { SettingsHub } from "../ipc/settings-ipc.ts";

/**
 * 自查（--shots=<目录>）：把客户端摆成几种样子，各存一张窗口自己的画面
 * （webContents.capturePage，不截屏幕，免得截到主人开着的别的窗口，见 docs/rules/09-testing.md §5）。
 * 改设置走和页面一样的那条路（hub.patch），菜单换档的帧耗时由页面打成 FRAMES 行。
 * 截图和量帧错开：换完档等动画播完再截，截屏本身会造成长帧。
 */

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 方案 × 明暗：一深一浅，加上圆角最小、最大的两个，看圆角阶梯 */
const LOOKS = [
  ["graphite", "dark"],
  ["graphite", "light"],
  ["vscode", "dark"],
  ["forest", "light"],
] as const;
const DARK = { appearance: { palette: "graphite", mode: "dark" } };
const MENU_MODES: MenuMode[] = ["icons", "hidden", "full"];

export async function runShots(
  win: BrowserWindow,
  hub: SettingsHub,
  send: (command: UiCommand) => void,
  dir: string,
): Promise<void> {
  fs.mkdirSync(dir, { recursive: true });
  // 页面里的警告和报错也打到终端上（PAGE 开头），自查时页面出错一眼能看到
  win.webContents.on("console-message", (event) => {
    if (event.level === "warning" || event.level === "error") {
      console.log(`PAGE ${event.level} ${event.message.slice(0, 400)}`);
    }
  });
  await new Promise<void>((resolve) => win.once("ready-to-show", resolve));
  win.setSize(1240, 800);
  win.center();
  win.showInactive();
  await wait(1200);

  const shot = async (name: string) => {
    const image = await win.webContents.capturePage();
    const file = path.join(dir, `${name}.png`);
    fs.writeFileSync(file, image.toPNG());
    console.log(`SHOT ${file}`);
  };

  for (const [palette, mode] of LOOKS) {
    const theme = `${palette}-${mode}`;
    hub.patch({ appearance: { palette, mode } });
    await wait(700);
    await shot(`home-${theme}`);
  }

  // 先只量帧：三档轮三圈，中间不截图（截屏本身会造成长帧）。
  // 换主题会重播入场动画，等它播完（约 1.5 秒）再开始，免得两段动画叠在一起量
  hub.patch(DARK);
  await wait(2000);
  for (let round = 0; round < 3; round++) {
    for (const mode of MENU_MODES) {
      hub.patch({ menu: { mode } });
      await wait(600);
    }
  }

  for (const mode of MENU_MODES) {
    hub.patch({ menu: { mode } });
    // 换档动画 0.26s，等它播完、FRAMES 打出来再截
    await wait(900);
    await shot(`menu-${mode}`);
  }

  for (const mode of ["dark", "light"] as const) {
    const theme = `graphite-${mode}`;
    hub.patch({ appearance: { palette: "graphite", mode } });
    send({ type: "open-settings", tab: "look" });
    await wait(800);
    await shot(`settings-look-${theme}`);
    send({ type: "close-settings" });
    await wait(400);
  }

  send({ type: "open-settings", tab: "about" });
  await wait(800);
  await shot("settings-about");
  send({ type: "close-settings" });
  await wait(400);

  hub.patch({
    appearance: { palette: "custom", mode: "light" },
    custom: { accent: "#0a84ff" },
  });
  send({ type: "open-settings", tab: "look" });
  await wait(800);
  await shot("settings-custom");
  send({ type: "close-settings" });
  await wait(400);

  hub.patch(DARK);
  for (const [label, width, height] of [
    ["narrow", 760, 520],
    ["wide", 1800, 1080],
  ] as const) {
    win.setSize(width, height);
    await wait(700);
    await shot(`size-${label}`);
  }
  console.log("SHOTS_DONE");
}
