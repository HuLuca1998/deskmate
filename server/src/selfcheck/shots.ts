import fs from "node:fs";
import path from "node:path";
import type { BrowserWindow } from "electron";
import type { IslandLayout } from "../contract/island.ts";
import type { MenuMode } from "../contract/settings.ts";
import type { PermissionService } from "../modules/permissions/service.ts";
import type { PinService } from "../modules/pins/service.ts";
import type { PlacementService } from "../modules/placements/service.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import type { SettingsService } from "../modules/settings/service.ts";
import type { ClientMotion } from "../modules/stage/service.ts";
import type { UiService } from "../modules/ui/service.ts";
import { writeCodexSample } from "../testing/codex-sample.ts";
import { runChatCheck } from "./chat-check.ts";
import { runDropCheck } from "./drop-check.ts";
import { runEditCheck } from "./edit-check.ts";
import { runMcpCheck } from "./mcp-check.ts";
import { runPluginCheck } from "./plugin-check.ts";
import { runPluginErrorCheck } from "./plugin-error-check.ts";
import { runPluginUpdateCheck } from "./plugin-update-check.ts";
import { runSplitCheck } from "./split-check.ts";
import { runWorkspaceGrantCheck } from "./workspace-grant-check.ts";
import { runWorkspacePluginCheck } from "./workspace-plugin-check.ts";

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
  services: {
    settings: SettingsService;
    ui: UiService;
    pins: PinService;
    pinned: { get(panel: string): BrowserWindow | undefined };
    islandWin: BrowserWindow | undefined;
    motion: ClientMotion | undefined;
    placements: PlacementService;
    islandLayout?(): IslandLayout;
    permissions?: PermissionService;
    plugins?: PluginService;
    /** 现在开着几条推送连接 */
    streams?(): number;
    /** 只跑其中一段：motion、edit、windows、mcp、chat */
    only?: string;
  },
  dir: string,
): Promise<void> {
  const hub = services.settings;
  const ui = services.ui;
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

  const shot = async (name: string, from: BrowserWindow = win) => {
    const image = await from.webContents.capturePage();
    const file = path.join(dir, `${name}.png`);
    fs.writeFileSync(file, image.toPNG());
    console.log(`SHOT ${file}`);
  };

  // --only=edit：只用真的鼠标事件走一遍首页编辑
  if (services.only === "edit") {
    hub.patch(DARK);
    await wait(800);
    await runEditCheck(win, { ui, placements: services.placements }, dir);
    console.log("SHOTS_DONE");
    return;
  }

  // --only=mcp：设置里的 MCP 分类，加两条服务后深浅主题各截一张（selfcheck/mcp-check.ts）
  if (services.only === "mcp") {
    await runMcpCheck(win, { settings: hub, ui }, shot, wait);
    console.log("SHOTS_DONE");
    return;
  }

  // --only=split：分屏出来的单独面板能关，点叉和 ⌘W 各走一遍（selfcheck/split-check.ts）
  if (services.only === "split") {
    await runSplitCheck(win, { settings: hub, ui }, shot, wait);
    console.log("SHOTS_DONE");
    return;
  }

  // --only=chat：对话面板，假 agent 演一轮、停在提问和权限卡，深浅主题各截（selfcheck/chat-check.ts）
  if (services.only === "chat") {
    await runChatCheck(win, services, shot, wait);
    console.log("SHOTS_DONE");
    return;
  }

  // --only=windows：开满窗口（客户端、岛、舞台、影子层、组件库、固定的小窗），在页面里真发请求量耗时。
  // 每个窗口挂一条 SSE 时开到第 6 个窗口就卡死（审查实测 4～15 秒超时），换成 WebSocket 后应当都是几毫秒
  if (services.only === "windows") {
    const { BrowserWindow: BW } = await import("electron");
    ui.setEditing(true);
    services.pins.pin("home");
    await wait(3000);
    const timing = `(async () => {
      const e = await window.deskmate.getEndpoint();
      const h = { Authorization: "Bearer " + e.token };
      const out = [];
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now();
        const r = await fetch(e.base + "/api/v1/settings/getSettings", { headers: h });
        await r.text();
        out.push(Math.round(performance.now() - t0));
      }
      const t1 = performance.now();
      const p = await fetch(e.base + "/api/v1/settings/updateSettings", { method: "PUT", headers: { ...h, "Content-Type": "application/json" }, body: "{}" });
      await p.text();
      out.push(Math.round(performance.now() - t1));
      return out.join(",");
    })()`;
    const windows = BW.getAllWindows().filter((w) => !w.isDestroyed());
    console.log(
      `WINDOWS open: ${windows.length}, push connections: ${services.streams?.() ?? "?"}`,
    );
    for (const w of windows) {
      const view =
        new URL(w.webContents.getURL()).searchParams.get("view") ??
        (new URL(w.webContents.getURL()).searchParams.get("pin")
          ? "pin"
          : "client");
      if (!["client", "library", "pin"].includes(view)) continue;
      console.log(
        `WINDOWS ${view}: getSettings x5 + updateSettings ms = ${await w.webContents.executeJavaScript(timing)}`,
      );
    }
    ui.setEditing(false);
    console.log("SHOTS_DONE");
    return;
  }

  // --only=plugin-update：插件市场已装版本号、一键全部更新、多要权限审批卡、查更新静默失败（深浅各一套）
  if (services.only === "plugin-update" && services.plugins) {
    await runPluginUpdateCheck(
      win,
      {
        plugins: services.plugins,
        settings: hub,
        ui,
      },
      shot,
    );
    console.log("SHOTS_DONE");
    return;
  }

  // --only=plugin-error：插件出错全套界面（菜单项标记、正在重启/已停面板、失败提示、重启恢复）+ 更新审批卡新加两行
  if (services.only === "plugin-error" && services.plugins) {
    await runPluginErrorCheck(
      win,
      {
        plugins: services.plugins,
        placements: services.placements,
        settings: hub,
        ui,
      },
      shot,
    );
    console.log("SHOTS_DONE");
    return;
  }

  // --only=workspace-grant：工作区授权卡、审批卡工作区行与标黄、设置里的授权列表与撤销（深浅各一套）
  if (services.only === "workspace-grant" && services.plugins) {
    await runWorkspaceGrantCheck(
      win,
      {
        plugins: services.plugins,
        settings: hub,
        ui,
      },
      shot,
    );
    console.log("SHOTS_DONE");
    return;
  }

  // --only=workspace-plugin：真开发客户端里实测工作区插件（安装、授权、文件预览、实时刷新、Git、省电、撤销）
  if (services.only === "workspace-plugin" && services.plugins) {
    await runWorkspacePluginCheck(
      win,
      {
        plugins: services.plugins,
        settings: hub,
        ui,
      },
      shot,
    );
    console.log("SHOTS_DONE");
    return;
  }

  // --only=plugins：装一个真插件，看组件库分组名、停用后的淡格子、影子层（DESKMATE_TEST_PLUGIN 可换插件）
  if (services.only === "plugins" && services.plugins) {
    hub.patch(DARK);
    await wait(800);
    await runPluginCheck(
      win,
      {
        plugins: services.plugins,
        placements: services.placements,
        ui,
        settings: hub,
      },
      dir,
    );
    console.log("SHOTS_DONE");
    return;
  }

  // --only=drop：进编辑后，从组件库拖到首页、灵动岛（真的鼠标事件）
  if (services.only === "drop" && services.islandLayout) {
    hub.patch(DARK);
    await wait(800);
    ui.setEditing(true);
    await wait(1500);
    await runDropCheck(
      win,
      {
        placements: services.placements,
        islandWin: services.islandWin,
        islandLayout: services.islandLayout,
      },
      dir,
    );
    ui.setEditing(false);
    await wait(500);
    console.log("SHOTS_DONE");
    return;
  }

  // --only=permissions：设置里的「权限」一深一浅，再叫一次缺麦克风，存申请弹窗
  if (services.only === "permissions" && services.permissions) {
    for (const mode of ["dark", "light"] as const) {
      hub.patch({ appearance: { palette: "graphite", mode } });
      ui.openSettings("permissions");
      await wait(900);
      await shot(`permissions-${mode}`);
      ui.closeSettings();
      await wait(400);
    }
    console.log(
      `PERM list ${JSON.stringify(services.permissions.list().items)}`,
    );
    const needed = services.permissions.require("microphone");
    await wait(900);
    await shot("permission-dialog");
    console.log(`PERM require microphone -> granted=${needed.granted}`);
    console.log("SHOTS_DONE");
    return;
  }

  // --only=environment：设置里的「环境」一深一浅（读的是本机真的环境，不装不改）
  // --only=codex：「Codex」那页，读的是样例配置（主人真的配置里有私有地址，不进截图）
  // --only=agy：「Antigravity」那页（模型表是本机真的 agy 拉来的）
  if (
    services.only === "environment" ||
    services.only === "codex" ||
    services.only === "agy"
  ) {
    const section = services.only;
    if (section === "codex")
      process.env.DESKMATE_CODEX_HOME = writeCodexSample(
        path.join(dir, "codex-sample"),
      );
    for (const mode of ["dark", "light"] as const) {
      hub.patch({ appearance: { palette: "graphite", mode } });
      ui.openSettings(section);
      // agent 的页第一次打开要现拉模型表（agy 要三秒左右），等它拉完再截
      await wait(section === "environment" ? 1500 : 6000);
      await shot(`${section}-${mode}`);
      ui.closeSettings();
      await wait(400);
    }
    console.log("SHOTS_DONE");
    return;
  }

  // --only=motion：只量客户端缩回岛、再长出来，连做三轮（调动画时用，几秒就跑完）
  if (services.only === "motion" && services.motion) {
    hub.patch(DARK);
    await wait(800);
    for (let round = 0; round < 3; round++) {
      await services.motion.close();
      await wait(1100);
      services.motion.open();
      await wait(1300);
    }
    console.log(
      `MOTION after 3 rounds: ${services.motion.current}, client visible=${win.isVisible()}`,
    );
    console.log("SHOTS_DONE");
    return;
  }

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
    ui.openSettings("general");
    await wait(800);
    await shot(`settings-general-${theme}`);
    ui.openSettings("look");
    await wait(500);
    await shot(`settings-look-${theme}`);
    ui.closeSettings();
    await wait(400);
  }

  ui.openSettings("about");
  await wait(800);
  await shot("settings-about");
  ui.closeSettings();
  await wait(400);

  hub.patch({
    appearance: { palette: "custom", mode: "light" },
    custom: { accent: "#0a84ff" },
  });
  ui.openSettings("look");
  await wait(800);
  await shot("settings-custom");
  ui.closeSettings();
  await wait(400);

  // 固定到桌面：首页拿出去成小窗口，客户端里留着「固定在桌面上」；一深一浅各一张，再放回来
  for (const mode of ["dark", "light"] as const) {
    hub.patch({ appearance: { palette: "graphite", mode } });
    services.pins.pin("home");
    await wait(1500);
    const pinWin = services.pinned.get("home");
    if (pinWin) await shot(`pin-window-${mode}`, pinWin);
    await shot(`pin-client-${mode}`);
    services.pins.unpin("home");
    await wait(600);
  }
  console.log(
    `PIN still pinned after unpin: ${JSON.stringify(services.pins.list().panels)}`,
  );

  // 灵动岛：收起、固定展开，一深一浅；再换大档、面板底色看一眼
  const islandWin = services.islandWin;
  if (islandWin) {
    islandWin.webContents.on("console-message", (event) => {
      if (event.level === "warning" || event.level === "error") {
        console.log(
          `PAGE island ${event.level} ${event.message.slice(0, 400)}`,
        );
      }
    });
    for (const mode of ["dark", "light"] as const) {
      hub.patch({
        appearance: { palette: "graphite", mode },
        island: { expanded: false },
      });
      await wait(700);
      await shot(`island-rest-${mode}`, islandWin);
      hub.patch({ island: { expanded: true } });
      await wait(900);
      await shot(`island-open-${mode}`, islandWin);
    }
    hub.patch({
      island: {
        size: "l",
        background: "panel",
        opacity: 0.6,
        cols: 6,
        rows: 2,
      },
    });
    await wait(900);
    await shot("island-open-panel", islandWin);
    hub.patch({
      island: {
        size: "m",
        background: "clear",
        opacity: 0.92,
        cols: 8,
        rows: 3,
        expanded: false,
      },
    });
    await wait(500);
  }

  // 客户端缩回岛、再从岛上长出来：页面打出 client-close / client-open 的帧耗时
  const motion = services.motion;
  if (motion) {
    hub.patch(DARK);
    await wait(600);
    await motion.close();
    await wait(1200);
    console.log(
      `MOTION after close: ${motion.current}, client visible=${win.isVisible()}`,
    );
    motion.open();
    await wait(1200);
    console.log(
      `MOTION after open: ${motion.current}, client visible=${win.isVisible()}`,
    );
  }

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
