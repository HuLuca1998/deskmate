import os from "node:os";
import path from "node:path";
import { app, type BrowserWindow, nativeTheme } from "electron";
import type { Channel, UiCommand } from "./contract/ipc.ts";
import { wireIpc } from "./ipc/settings-ipc.ts";
import { runShots } from "./selfcheck/shots.ts";
import { JsonFile } from "./store/json-file.ts";
import { readBuildInfo } from "./update/build-info.ts";
import { bundleOf } from "./update/install.ts";
import { sendUpdateState, wireUpdateIpc } from "./update/ipc.ts";
import { Updater } from "./update/updater.ts";
import { installAppMenu } from "./windows/app-menu.ts";
import {
  applyColorMode,
  createClientWindow,
  windowBackground,
} from "./windows/client-window.ts";

/**
 * 主进程入口。现在只有一个客户端窗口；灵动岛、菜单栏形态、内核与插件都还没有。
 *
 * 运行参数：
 *   --shots=<目录>  自查：换主题、菜单三档、设置、窄宽两种尺寸，各存一张窗口画面后退出。
 *                   不读不写主人的存盘，用一个临时的用户数据目录。
 *   --apply-update  自查：查到新版就直接更新并重启（配合 DESKMATE_UPDATE_API 指向本地造的发布服务，
 *                   把「下载 → 替换 .app → 重启」整条走一遍，见 docs/adr-006-版本与更新.md）。
 */

function argValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
}

const shotsDir = argValue("shots");
if (shotsDir) {
  // 自查用自己的用户数据目录：不碰主人的存盘，也不和主人开着的那个抢单实例锁
  app.setPath(
    "userData",
    path.join(os.tmpdir(), `deskmate-shots-${process.pid}`),
  );
}

let client: BrowserWindow | undefined;
let updater: Updater | undefined;
let quitting = false;
const dataDir = shotsDir ? undefined : app.getPath("userData");
const settingsFile = new JsonFile(dataDir, "settings-v2.json");
const dockFile = new JsonFile(dataDir, "dock-v1.json");

function send(command: UiCommand): void {
  const channel: Channel = "ui:command";
  if (client && !client.isDestroyed())
    client.webContents.send(channel, command);
}

/**
 * 退出。不只用 app.quit()：测试客户端里实测它只是「请每个窗口关闭」，
 * 有窗口会留下来（docs/rules/05-electron.md §6）。先把存盘写掉，再逐个销毁窗口。
 */
function shutdown(): void {
  if (quitting) return;
  quitting = true;
  settingsFile.flush();
  dockFile.flush();
  updater?.stop();
  if (client && !client.isDestroyed()) client.destroy();
  // stdout 接到管道上时是攒着写的，直接退出会丢掉最后几行（自查的 FRAMES 实测丢过）：写完再退
  process.stdout.write("", () => app.exit(0));
}

async function start(): Promise<void> {
  const hub = wireIpc({
    settingsFile,
    dockFile,
    windows: () => (client ? [client] : []),
    appInfo: () => ({
      owner: os.userInfo().username,
      version: app.getVersion(),
    }),
    onSettings: (settings) => {
      applyColorMode(settings);
      if (client && !client.isDestroyed()) {
        client.setBackgroundColor(windowBackground(settings));
      }
    },
  });
  const build = readBuildInfo(app.getAppPath(), process.env);
  updater = new Updater({
    currentVersion: app.getVersion(),
    build,
    cacheDir: dataDir ? path.join(dataDir, "updates") : undefined,
    // 开发态跑的是 node_modules 里的 Electron.app，那不是我们的包：只认打包脚本打出来的
    bundle: build.packaged ? bundleOf(process.execPath) : null,
    arch: process.arch,
    onChange: (state) => sendUpdateState(client ? [client] : [], state),
    quit: shutdown,
  });
  wireUpdateIpc(updater);
  installAppMenu(() => {
    client?.show();
    send({ type: "open-settings" });
  });

  // 先定明暗再开窗口：窗口底色要按它取
  applyColorMode(hub.get());
  // 系统外观变了（跟随系统时）：窗口底色跟着换
  nativeTheme.on("updated", () => {
    if (client && !client.isDestroyed()) {
      client.setBackgroundColor(windowBackground(hub.get()));
    }
  });
  client = createClientWindow(hub.get());
  // 现在只有这一个窗口，关掉它就是退出；有了灵动岛之后改成收回岛上
  client.on("closed", () => {
    client = undefined;
    shutdown();
  });

  // 打开后先查一次更新（没配置发布地址时什么都不做），之后每天一次
  updater.startDaily();
  if (process.argv.includes("--apply-update")) {
    const u = updater;
    void u.check().then(() => {
      const state = u.apply();
      console.log(
        `UPDATE ${state.progress.phase} ${state.progress.error ?? ""}`,
      );
    });
  }
  if (shotsDir) {
    await runShots(client, hub, send, path.resolve(shotsDir));
    shutdown();
    return;
  }
  client.once("ready-to-show", () => client?.show());
}

if (!shotsDir && !app.requestSingleInstanceLock()) {
  // 已经开着一个了：把那个叫到前面来，这个直接退
  app.exit(0);
} else {
  app.on("second-instance", () => {
    if (!client) return;
    if (client.isMinimized()) client.restore();
    client.show();
    client.focus();
  });
  // ⌘Q、Dock 菜单的退出都走同一条路
  app.on("before-quit", (event) => {
    event.preventDefault();
    shutdown();
  });
  app.whenReady().then(() => {
    start().catch((err: unknown) => {
      console.error("DESKMATE_FAILED", err);
      app.exit(1);
    });
  });
}
