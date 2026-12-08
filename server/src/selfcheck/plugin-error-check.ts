import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BrowserWindow } from "electron";
import type { PlacementService } from "../modules/placements/service.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import type { SettingsService } from "../modules/settings/service.ts";
import type { UiService } from "../modules/ui/service.ts";

/**
 * 自查（--shots=<目录> --only=plugin-error）：用本地临时 git 仓库装两个真插件（一个正常、一个模拟出错），
 * 走完批 B 插件出错的全套视觉与交互（菜单项出错标记、正在重启与已停两种出错面板、连崩停下弹提示并点击打开、
 * 手动重启恢复、首页出错组件格），再给插件推一个多要了 tools 且改了 MCP 命令的新提交，截设置里的更新审批卡。
 */
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "Deskmate Selfcheck",
  GIT_AUTHOR_EMAIL: "selfcheck@deskmate.local",
  GIT_COMMITTER_NAME: "Deskmate Selfcheck",
  GIT_COMMITTER_EMAIL: "selfcheck@deskmate.local",
};

function gitCommit(dir: string, message: string): void {
  execFileSync("git", ["add", "-A"], {
    cwd: dir,
    env: GIT_ENV,
    stdio: "ignore",
  });
  execFileSync("git", ["commit", "-m", message], {
    cwd: dir,
    env: GIT_ENV,
    stdio: "ignore",
  });
}

function makePluginRepo(
  dir: string,
  manifest: Record<string, unknown>,
  pageText: string,
): void {
  fs.mkdirSync(path.join(dir, "ui"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "deskmate-plugin.json"),
    JSON.stringify(manifest, null, 2),
  );
  fs.writeFileSync(
    path.join(dir, "main.js"),
    "export function activate() {}\n",
  );
  fs.writeFileSync(
    path.join(dir, "ui/index.html"),
    `<!doctype html><meta charset="utf-8"><body style="margin:0;padding:24px;font:14px -apple-system,sans-serif">${pageText}</body>`,
  );
  execFileSync("git", ["init", "-b", "main"], {
    cwd: dir,
    env: GIT_ENV,
    stdio: "ignore",
  });
  gitCommit(dir, "initial");
}

function clickAt(
  win: BrowserWindow,
  pt: { x: number; y: number },
  parkMouse = true,
): void {
  win.webContents.sendInputEvent({
    type: "mouseDown",
    x: pt.x,
    y: pt.y,
    button: "left",
    clickCount: 1,
  });
  win.webContents.sendInputEvent({
    type: "mouseUp",
    x: pt.x,
    y: pt.y,
    button: "left",
    clickCount: 1,
  });
  if (parkMouse)
    win.webContents.sendInputEvent({ type: "mouseMove", x: 640, y: 120 });
}

async function centerOf(
  win: BrowserWindow,
  selector: string,
): Promise<{ x: number; y: number } | null> {
  return win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
  })()`);
}

async function waitForStatus(
  plugins: PluginService,
  id: string,
  status: string,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const list = (
      plugins.list() as {
        plugins: { manifest?: { id: string }; status: string }[];
      }
    ).plugins;
    if (list.find((p) => p.manifest?.id === id)?.status === status) return true;
    await wait(150);
  }
  return false;
}

export async function runPluginErrorCheck(
  win: BrowserWindow,
  services: {
    plugins: PluginService;
    placements: PlacementService;
    settings: SettingsService;
    ui: UiService;
  },
  shot: (name: string) => Promise<void>,
): Promise<void> {
  const tmpRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "deskmate-plugin-error-"),
  );
  const okRepo = path.join(tmpRoot, "demo-ok");
  const crashRepo = path.join(tmpRoot, "crash-demo");
  try {
    makePluginRepo(
      okRepo,
      {
        id: "demo-ok",
        name: "Notes Helper",
        description: "Healthy companion plugin for visual comparison",
        version: "1.0.0",
        engines: { deskmate: "^1.0" },
        main: "main.js",
        ui: "ui",
        contributes: {
          menu: [
            {
              id: "main",
              title: "Notes Helper",
              icon: "book",
              page: "index.html",
            },
          ],
        },
      },
      "OK plugin page",
    );
    const crashManifestV1: Record<string, unknown> = {
      id: "crash-demo",
      name: "Idea Board",
      description: "Sample plugin for error UI and upgrade approval checks",
      version: "1.0.0",
      engines: { deskmate: "^1.0" },
      main: "main.js",
      ui: "ui",
      permissions: {
        hosts: ["https://api.example.com"],
        media: false,
        tools: false,
      },
      contributes: {
        menu: [
          {
            id: "main",
            title: "Idea Board",
            icon: "sparkles",
            page: "index.html",
          },
        ],
        widgets: [
          {
            id: "board",
            title: "Idea Card",
            description: "Page widget",
            sizes: [[4, 2]],
            page: "index.html",
          },
        ],
        mcp: [
          {
            id: "status",
            name: "Status MCP",
            url: "https://mcp.example.com/status",
          },
          {
            id: "docs",
            name: "Docs MCP",
            description: "Local docs search server",
            command: "node",
            args: ["server.js"],
          },
        ],
      },
    };
    makePluginRepo(crashRepo, crashManifestV1, "Idea Board live page");

    const okStaged = (await services.plugins.inspect(okRepo, undefined)) as {
      token: string;
    };
    services.plugins.install(okStaged.token);
    const crashStaged = (await services.plugins.inspect(
      crashRepo,
      undefined,
    )) as { token: string };
    services.plugins.install(crashStaged.token);

    services.settings.patch({
      appearance: { palette: "graphite", mode: "dark" },
      menu: {
        mode: "full",
        pinnedPlugins: ["pluginDemoOkMain", "pluginCrashDemoMain"],
      },
    });
    const home = services.placements.get("home") ?? [];
    services.placements.save("home", [
      ...home,
      {
        key: "crash-board-check",
        widget: "crash-demo.board",
        x: 1,
        y: 9,
        w: 4,
        h: 2,
      },
    ]);
    await wait(1200);

    // 1. 触发 3 次崩（退避 1s -> 5s -> 30s），停在 30 秒「正在重启」窗口，截深浅两张
    services.plugins.fail("crash-demo", "process gone: crashed");
    await waitForStatus(services.plugins, "crash-demo", "running", 4000);
    services.plugins.fail("crash-demo", "process gone: crashed");
    await waitForStatus(services.plugins, "crash-demo", "running", 8000);
    services.plugins.fail("crash-demo", "process gone: crashed");
    await wait(600);

    const menuPt = await centerOf(
      win,
      '[data-menu-pane] button[data-plugin-error="retrying"]',
    );
    if (menuPt) clickAt(win, menuPt);
    await wait(700);
    const retryingState = await win.webContents.executeJavaScript(
      `document.querySelector('[data-plugin-error-panel]')?.getAttribute('data-plugin-error-panel') ?? 'none'`,
    );
    console.log(
      `PLUGIN_ERROR retrying panel state=${retryingState} (expect retrying)`,
    );
    await shot("error-retrying-dark");

    services.settings.patch({
      appearance: { palette: "graphite", mode: "light" },
    });
    await wait(800);
    await shot("error-retrying-light");

    // 2. 等第 3 次自动重启完成（30s），触发第 4 次崩 -> 停在 error 并发布 plugins.failed 弹提示
    services.settings.patch({
      appearance: { palette: "graphite", mode: "dark" },
    });
    await waitForStatus(services.plugins, "crash-demo", "running", 35_000);
    await wait(300);
    services.plugins.fail("crash-demo", "not responding");
    await wait(700);

    const stoppedState = await win.webContents.executeJavaScript(
      `({ panel: document.querySelector('[data-plugin-error-panel]')?.getAttribute('data-plugin-error-panel') ?? 'none', toast: Boolean(document.querySelector('[data-plugin-failed-toast="crash-demo"]')) })`,
    );
    console.log(
      `PLUGIN_ERROR stopped panel=${stoppedState.panel} toast=${stoppedState.toast} (expect stopped, true)`,
    );
    await shot("error-stopped-toast-dark");

    services.settings.patch({
      appearance: { palette: "graphite", mode: "light" },
    });
    await wait(800);
    await shot("error-stopped-toast-light");

    // 3. 切回首页截出错组件格，再点击底部提示确认能跳回插件面板
    const homeBtn = await centerOf(
      win,
      "[data-menu-pane] nav > div:first-child button",
    );
    if (homeBtn) clickAt(win, homeBtn);
    await wait(600);
    await shot("error-home-widget-light");
    services.settings.patch({
      appearance: { palette: "graphite", mode: "dark" },
    });
    await wait(700);
    await shot("error-home-widget-dark");

    const toastBtn = await centerOf(
      win,
      '[data-plugin-failed-toast="crash-demo"] button',
    );
    if (toastBtn) {
      clickAt(win, toastBtn);
      await wait(500);
      const backToError = await win.webContents.executeJavaScript(
        `Boolean(document.querySelector('[data-plugin-error-panel="stopped"]'))`,
      );
      console.log(
        `PLUGIN_ERROR click toast opened error panel=${backToError} (expect true)`,
      );
    } else {
      const stoppedMenu = await centerOf(
        win,
        '[data-menu-pane] button[data-plugin-error="stopped"]',
      );
      if (stoppedMenu) clickAt(win, stoppedMenu);
      await wait(500);
    }

    // 展开出错详情 + 打开「插件」浮层，截深浅两张
    const detailsBtn = await centerOf(win, "[data-plugin-error-details]");
    if (detailsBtn) clickAt(win, detailsBtn);
    await wait(350);
    const groupTrigger = await centerOf(
      win,
      '[data-menu-pane] button[aria-haspopup="menu"]',
    );
    if (groupTrigger) clickAt(win, groupTrigger, false);
    await wait(400);
    await shot("error-popover-details-dark");

    services.settings.patch({
      appearance: { palette: "graphite", mode: "light" },
    });
    await wait(800);
    if (!(await centerOf(win, '[role="menu"]')) && groupTrigger) {
      clickAt(win, groupTrigger, false);
      await wait(400);
    }
    await shot("error-popover-details-light");
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    await wait(300);

    // 4. 点击重启按钮，验证恢复 running 并加载页面 iframe
    const restartBtn = await centerOf(win, "[data-plugin-restart]");
    if (restartBtn) clickAt(win, restartBtn);
    await wait(1200);
    const recovered = await win.webContents.executeJavaScript(
      `({ hasErrorPanel: Boolean(document.querySelector('[data-plugin-error-panel]')), hasIframe: Boolean(document.querySelector('iframe')) })`,
    );
    console.log(
      `PLUGIN_ERROR after restart hasErrorPanel=${recovered.hasErrorPanel} hasIframe=${recovered.hasIframe} (expect false, true)`,
    );

    // 5. 推 v1.1.0（新增 tools 权限 + 改 MCP 命令参数），在设置里点检查更新，截审批卡深浅两张
    const crashManifestV2 = {
      ...crashManifestV1,
      version: "1.1.0",
      permissions: {
        hosts: ["https://api.example.com"],
        media: false,
        tools: true,
      },
      contributes: {
        ...(crashManifestV1.contributes as Record<string, unknown>),
        mcp: [
          {
            id: "status",
            name: "Status MCP",
            url: "https://mcp.example.com/status",
          },
          {
            id: "docs",
            name: "Docs MCP",
            description: "Local docs search server with write mode",
            command: "node",
            args: ["server.js", "--allow-write"],
          },
        ],
      },
    };
    fs.writeFileSync(
      path.join(crashRepo, "deskmate-plugin.json"),
      JSON.stringify(crashManifestV2, null, 2),
    );
    gitCommit(crashRepo, "upgrade with tools and mcp change");

    services.settings.patch({
      appearance: { palette: "graphite", mode: "dark" },
    });
    services.ui.openSettings("plugin:crash-demo");
    await wait(800);
    const checkBtn = await centerOf(
      win,
      "[role='dialog'] button[data-plugin-check-upgrade]",
    );
    if (checkBtn) clickAt(win, checkBtn);
    await wait(1600);
    await win.webContents.executeJavaScript(`(() => {
      const card = [...document.querySelectorAll('[role="dialog"] dl')].at(-1);
      card?.scrollIntoView({ block: "center" });
    })()`);
    await wait(300);
    const upgradeCheck = (await win.webContents.executeJavaScript(`(() => {
      const dl = [...document.querySelectorAll('[role="dialog"] dl')].at(-1);
      if (!dl) return null;
      const labels = [...dl.querySelectorAll('dt')].map((el) => (el.textContent ?? '').trim());
      const seen = new Set();
      const duplicates = labels.filter((l) => (seen.has(l) ? true : (seen.add(l), false)));
      return {
        duplicates,
        toolsMarked: Boolean(dl.querySelector('[data-staged-change="tools"].text-warn')),
        docsMarked: Boolean(dl.querySelector('[data-staged-mcp="docs"][data-staged-change="mcp"]')),
        statusPresent: Boolean(dl.querySelector('[data-staged-mcp="status"]')),
        statusMarked: Boolean(dl.querySelector('[data-staged-mcp="status"][data-staged-change="mcp"]')),
      };
    })()`)) as {
      duplicates: string[];
      toolsMarked: boolean;
      docsMarked: boolean;
      statusPresent: boolean;
      statusMarked: boolean;
    } | null;
    console.log(
      `PLUGIN_ERROR upgrade card duplicates=${upgradeCheck?.duplicates.length ?? -1} toolsMarked=${upgradeCheck?.toolsMarked} docsMarked=${upgradeCheck?.docsMarked} statusPresent=${upgradeCheck?.statusPresent} statusMarked=${upgradeCheck?.statusMarked} (expect 0, true, true, true, false)`,
    );
    if (
      !upgradeCheck ||
      upgradeCheck.duplicates.length > 0 ||
      !upgradeCheck.toolsMarked ||
      !upgradeCheck.docsMarked ||
      !upgradeCheck.statusPresent ||
      upgradeCheck.statusMarked
    ) {
      throw new Error(
        `staged upgrade card assertion failed: ${JSON.stringify(upgradeCheck)}`,
      );
    }
    await shot("staged-upgrade-dark");

    services.settings.patch({
      appearance: { palette: "graphite", mode: "light" },
    });
    await wait(800);
    await shot("staged-upgrade-light");
    services.ui.closeSettings();
    await wait(300);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}
