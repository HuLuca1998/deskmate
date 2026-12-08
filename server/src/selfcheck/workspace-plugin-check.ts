import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BrowserWindow } from "electron";
import type { PluginService } from "../modules/plugins/service.ts";
import type { SettingsService } from "../modules/settings/service.ts";
import type { UiService } from "../modules/ui/service.ts";
import { getPresence } from "../plugins/plugin-streams.ts";
import {
  callApi,
  centerOf,
  clickAt,
  clickInFrame,
  findPluginFrame,
  openSidebarHome,
  openSidebarPluginMenu,
  wait,
  waitUntil,
} from "./workspace-plugin-dom.ts";
import {
  createWorkspaceFixture,
  preparePluginSource,
  readPluginMenuTitles,
} from "./workspace-plugin-fixture.ts";
import {
  verifyFilesAndLiveRefresh,
  verifyGitPage,
} from "./workspace-plugin-pages.ts";

/**
 * 自查（--shots=<目录> --only=workspace-plugin）：
 * 在真客户端里把工作区插件（~/work/deskmate-plugins/workspace）全流程跑通：
 * 1. 临时项目 git 仓库；2. 设置 → 插件本机安装与审批卡核对；3. 未授权 → 请求访问 → 宿主授权卡同意；
 * 4. 文件页预览；5. 外部写盘实时刷新；6. Git 页；7. 省电；8. 设置撤销授权；+ FRAMES 与深浅截图。
 */

const DEFAULT_PLUGIN_PATH = path.join(
  os.homedir(),
  "work/deskmate-plugins/workspace",
);

export async function runWorkspacePluginCheck(
  win: BrowserWindow,
  services: {
    plugins: PluginService;
    settings: SettingsService;
    ui: UiService;
  },
  shot: (name: string) => Promise<void>,
): Promise<void> {
  const pluginPath =
    process.env.DESKMATE_WORKSPACE_PLUGIN ?? DEFAULT_PLUGIN_PATH;
  if (!fs.existsSync(path.join(pluginPath, "deskmate-plugin.json"))) {
    throw new Error(`workspace plugin not found at: ${pluginPath}`);
  }
  const menuTitles = readPluginMenuTitles(pluginPath);

  const tmpRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "deskmate-workspace-plugin-"),
  );
  const { projectDir } = createWorkspaceFixture(tmpRoot);
  const { source: installSource, snapshotted } = preparePluginSource(
    pluginPath,
    tmpRoot,
  );
  if (snapshotted) {
    console.log(
      `WORKSPACE_PLUGIN using local build snapshot for uncommitted plugin edits: ${installSource}`,
    );
  }

  try {
    // 1. 添加临时项目
    await callApi(win, "POST", "/api/v1/projects/addProject", {
      path: projectDir,
    });
    console.log(`WORKSPACE_PLUGIN step1 project added: ${projectDir}`);

    // 2. 设置 → 插件 → 本机路径安装工作区插件，审批卡核对工作区行并点装
    services.settings.patch({
      appearance: { palette: "graphite", mode: "dark" },
    });
    services.ui.openSettings("plugins");
    await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `Boolean(document.querySelector("[role='dialog'] form input"))`,
        ),
      5000,
      "plugin install form input",
    );
    const inputPt = await centerOf(win, "[role='dialog'] form input");
    if (!inputPt) throw new Error("plugin install source input not found");
    await clickAt(win, inputPt, false);
    await wait(100);
    await win.webContents.insertText(installSource);
    await wait(200);
    const submitPt = await centerOf(
      win,
      "[role='dialog'] form button[type='submit']",
    );
    if (!submitPt) throw new Error("plugin inspect submit button not found");
    await clickAt(win, submitPt);

    await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `Boolean(document.querySelector('[data-staged-workspace]'))`,
        ),
      15000,
      "staged approval card with workspace row",
    );
    const stagedInfo = (await win.webContents.executeJavaScript(`(() => {
      const ws = document.querySelector('[data-staged-workspace]');
      ws?.scrollIntoView({ block: 'center' });
      const dt = ws?.parentElement?.previousElementSibling?.textContent?.trim() ?? '';
      return {
        hasWorkspaceRow: Boolean(ws),
        label: dt,
        hasFilesCap: Boolean(document.querySelector('[data-staged-workspace-cap="files"]')),
        hasGitCap: Boolean(document.querySelector('[data-staged-workspace-cap="git"]')),
      };
    })()`)) as {
      hasWorkspaceRow: boolean;
      label: string;
      hasFilesCap: boolean;
      hasGitCap: boolean;
    };
    console.log(`WORKSPACE_PLUGIN step2 staged=${JSON.stringify(stagedInfo)}`);
    if (
      !stagedInfo.hasWorkspaceRow ||
      !stagedInfo.hasFilesCap ||
      !stagedInfo.hasGitCap ||
      !stagedInfo.label
    ) {
      throw new Error(
        `staged card missing workspace caps: ${JSON.stringify(stagedInfo)}`,
      );
    }
    await wait(300);
    await shot("staged-install-dark");

    const approvePt = await centerOf(win, "[data-staged-approve]");
    if (!approvePt) throw new Error("staged approve button not found");
    await clickAt(win, approvePt);
    await waitUntil(
      async () => Boolean(services.plugins.active("workspace")),
      10000,
      "workspace plugin active",
    );
    await wait(400);
    services.ui.closeSettings();
    await wait(400);

    // 3. 打开插件「文件」页 → 没授权（截深浅）→ 点请求访问 → 宿主授权卡（截深浅）→ 点同意 → 文件树出来
    await openSidebarPluginMenu(win, menuTitles.files);
    await waitUntil(
      async () => {
        const f = findPluginFrame(win, "files.html");
        if (!f) return false;
        return Boolean(
          await f
            .executeJavaScript(
              `Boolean(document.querySelector('.auth-req-btn'))`,
            )
            .catch(() => false),
        );
      },
      10000,
      "files page unauthorized state",
    );
    await wait(500);
    await shot("unauthorized-dark");

    services.settings.patch({
      appearance: { palette: "graphite", mode: "light" },
    });
    await wait(700);
    await shot("unauthorized-light");
    services.settings.patch({
      appearance: { palette: "graphite", mode: "dark" },
    });
    await wait(600);

    const filesFrame = findPluginFrame(win, "files.html");
    if (!filesFrame) throw new Error("files iframe missing");
    await clickInFrame(
      win,
      filesFrame,
      "files.html",
      `(() => {
        const b = document.querySelector('.auth-req-btn');
        if (!b) return null;
        const r = b.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`,
      "request access button",
    );
    await wait(400);
    const authBtnState = await filesFrame.executeJavaScript(`(() => {
      const b = document.querySelector('.auth-req-btn');
      const fb = document.querySelector('.auth-feedback');
      return {
        disabled: b?.hasAttribute('disabled') ?? null,
        feedbackHidden: fb?.hasAttribute('hidden') ?? null,
      };
    })()`);
    console.log(
      `WORKSPACE_PLUGIN step3 afterClickAuthBtn=${JSON.stringify(authBtnState)}`,
    );

    await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `Boolean(document.querySelector('[data-workspace-grant-dialog]'))`,
        ),
      6000,
      "host workspace grant card",
    );
    await wait(500);
    await shot("grant-card-dark");

    services.settings.patch({
      appearance: { palette: "graphite", mode: "light" },
    });
    await wait(700);
    await shot("grant-card-light");
    services.settings.patch({
      appearance: { palette: "graphite", mode: "dark" },
    });
    await wait(600);

    const allowPt = await centerOf(win, "[data-workspace-grant-allow]");
    if (!allowPt) throw new Error("grant allow button not found");
    await clickAt(win, allowPt);

    await waitUntil(
      async () =>
        Boolean(
          await filesFrame
            .executeJavaScript(
              `document.querySelectorAll('.tree-row').length >= 4 && !document.querySelector('.auth-card')`,
            )
            .catch(() => false),
        ),
      8000,
      "file tree loaded after grant",
    );
    await wait(500);
    console.log("WORKSPACE_PLUGIN step3 grant & tree loaded");

    // 4 & 5. 文件页验证 + 实时刷新 + FRAMES
    await verifyFilesAndLiveRefresh(
      win,
      filesFrame,
      projectDir,
      services.settings,
      shot,
    );

    // 6. Git 页验证
    await verifyGitPage(win, menuTitles.git, services.settings, shot);

    // 7. 省电：切回「文件」确认在场 → 切走「首页」释放流与 watch → 隐藏期写盘 → 切回重订并验证新内容和实时 watch
    await openSidebarPluginMenu(win, menuTitles.files);
    await waitUntil(
      async () => {
        const f = findPluginFrame(win, "files.html");
        if (!f) return false;
        const ready = await f
          .executeJavaScript(
            `document.querySelectorAll('.tree-row').length >= 4`,
          )
          .catch(() => false);
        return Boolean(ready) && getPresence("workspace").visible >= 1;
      },
      8000,
      "files page active again before power-save check",
    );
    const presenceBeforeHide = getPresence("workspace");
    console.log(
      `WORKSPACE_PLUGIN step7 beforeHide presence=${JSON.stringify(presenceBeforeHide)}`,
    );

    await openSidebarHome(win);
    await waitUntil(
      async () => {
        const p = getPresence("workspace");
        return (
          p.open === 0 && p.visible === 0 && !findPluginFrame(win, "files.html")
        );
      },
      6000,
      "plugin stream closed & watch released when panel hidden",
    );
    console.log(
      `WORKSPACE_PLUGIN step7 hidden presence=${JSON.stringify(getPresence("workspace"))} frameMounted=${Boolean(findPluginFrame(win, "files.html"))}`,
    );

    fs.appendFileSync(
      path.join(projectDir, "README.md"),
      "\nEdited while plugin panel was hidden: HIDDEN_EDIT_V4\n",
    );
    fs.writeFileSync(
      path.join(projectDir, "created-while-hidden.ts"),
      "export const createdWhileHidden = true;\n",
    );
    await wait(500);

    await openSidebarPluginMenu(win, menuTitles.files);
    await waitUntil(
      async () => {
        const f = findPluginFrame(win, "files.html");
        if (!f) return false;
        const state = (await f
          .executeJavaScript(`(() => {
            const hasEdit = document.querySelector('.code-scroll')?.textContent?.includes('HIDDEN_EDIT_V4') ?? false;
            const hasFile = [...document.querySelectorAll('.tree-row')].some((el) => el.getAttribute('title') === 'created-while-hidden.ts');
            return { hasEdit, hasFile };
          })()`)
          .catch(() => ({ hasEdit: false, hasFile: false }))) as {
          hasEdit: boolean;
          hasFile: boolean;
        };
        return (
          getPresence("workspace").visible >= 1 &&
          state.hasEdit &&
          state.hasFile
        );
      },
      8000,
      "resubscribed and synced changes made while hidden",
    );
    const filesFrame3 = findPluginFrame(win, "files.html");
    if (!filesFrame3) throw new Error("files iframe missing after resume");

    const tResumeEdit = performance.now();
    fs.appendFileSync(
      path.join(projectDir, "README.md"),
      "Live edit after resume: RESUBSCRIBED_LIVE_V5\n",
    );
    await waitUntil(
      async () =>
        Boolean(
          await filesFrame3.executeJavaScript(
            `document.querySelector('.code-scroll')?.textContent?.includes('RESUBSCRIBED_LIVE_V5') ?? false`,
          ),
        ),
      6000,
      "live watch working after panel resumed",
      30,
    );
    console.log(
      `WORKSPACE_PLUGIN step7 resumed presence=${JSON.stringify(getPresence("workspace"))} resumeEditMs=${Math.round(performance.now() - tResumeEdit)}`,
    );

    // 8. 设置里撤销授权 → 插件页面回到没授权的样子
    services.ui.openSettings("plugin:workspace");
    await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `document.querySelectorAll('[data-workspace-grant-row]').length >= 1`,
        ),
      5000,
      "workspace grant row in settings",
    );
    await win.webContents.executeJavaScript(`(() => {
      document.querySelector('[data-plugin-workspace-grants]')?.scrollIntoView({ block: 'center' });
    })()`);
    await wait(300);
    const revokePt = await centerOf(win, "[data-workspace-revoke]");
    if (!revokePt) throw new Error("revoke button not found");
    await clickAt(win, revokePt);
    await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `Boolean(document.querySelector('[data-workspace-grants-empty]'))`,
        ),
      5000,
      "workspace grants empty after revoke",
    );
    services.ui.closeSettings();
    // 宿主撤销时补发 resyncRequired（adr-020 补记），开着的页面要自己回到没授权的样子，不靠手动刷新
    const revokedAt = Date.now();
    await waitUntil(
      async () =>
        Boolean(
          await filesFrame3.executeJavaScript(
            `Boolean(document.querySelector('.auth-card'))`,
          ),
        ),
      3000,
      "files page returns to unauthorized state by itself after revoke",
    );
    console.log(
      `WORKSPACE_PLUGIN step8 autoUnauthorized=true ms=${Date.now() - revokedAt}`,
    );
  } finally {
    if (!win.isDestroyed() && win.webContents.debugger.isAttached()) {
      win.webContents.debugger.detach();
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}
