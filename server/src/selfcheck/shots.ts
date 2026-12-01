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

/** 一深一浅两个主题，加上圆角最小、最大的两个，看圆角阶梯 */
const THEMES = ["midnight", "paper", "vscode", "forest"];
const MENU_MODES: MenuMode[] = ["icons", "hidden", "full"];

export async function runShots(
  win: BrowserWindow,
  hub: SettingsHub,
  send: (command: UiCommand) => void,
  dir: string,
): Promise<void> {
  fs.mkdirSync(dir, { recursive: true });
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

  for (const theme of THEMES) {
    hub.patch({ theme });
    await wait(700);
    await shot(`home-${theme}`);
  }

  // 先只量帧：三档轮三圈，中间不截图（截屏本身会造成长帧）。
  // 换主题会重播入场动画，等它播完（约 1.5 秒）再开始，免得两段动画叠在一起量
  hub.patch({ theme: "midnight" });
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

  for (const theme of ["midnight", "paper"]) {
    hub.patch({ theme });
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
    theme: "custom",
    custom: {
      scheme: "light",
      bg: "#e9e8e3",
      panel: "#f6f5f2",
      accent: "#0a84ff",
    },
  });
  send({ type: "open-settings", tab: "look" });
  await wait(800);
  await shot("settings-custom");
  send({ type: "close-settings" });
  await wait(400);

  hub.patch({ theme: "midnight" });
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
