import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BrowserWindow } from "electron";
import type { PluginService } from "../modules/plugins/service.ts";
import type { SettingsService } from "../modules/settings/service.ts";
import type { UiService } from "../modules/ui/service.ts";

/**
 * 自查（--shots=<目录> --only=workspace-grant）：
 * 1. 创建两个本地 git 项目与一个声明 permissions.workspace 的假插件；
 * 2. 推一个新增 git 权限的更新提交，截深浅两张安装/更新审批卡（核对工作区行与标黄）；
 * 3. 点同意安装更新，插件后台自动向两个项目发起工作区授权请求，截深浅两张授权卡（含 1/2 排队）；
 * 4. 真鼠标点允许两次，打开设置 → 插件详情截深浅两张授权列表；
 * 5. 真鼠标验证单项目撤销与一键全撤生效。
 */
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "Deskmate Selfcheck",
  GIT_AUTHOR_EMAIL: "selfcheck@deskmate.local",
  GIT_COMMITTER_NAME: "Deskmate Selfcheck",
  GIT_COMMITTER_EMAIL: "selfcheck@deskmate.local",
};

function gitInitCommit(dir: string, message: string): void {
  execFileSync("git", ["init", "-b", "main"], {
    cwd: dir,
    env: GIT_ENV,
    stdio: "ignore",
  });
  gitCommit(dir, message);
}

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

function makeProjectDir(root: string, name: string): string {
  const dir = path.join(root, name);
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "README.md"), `# ${name}\n`);
  fs.writeFileSync(path.join(dir, "src/index.ts"), "export const ok = true;\n");
  gitInitCommit(dir, "init project");
  return dir;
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
    win.webContents.sendInputEvent({ type: "mouseMove", x: 620, y: 80 });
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

async function callApi(
  win: BrowserWindow,
  method: string,
  route: string,
  body?: unknown,
): Promise<unknown> {
  const r = await win.webContents.executeJavaScript(`(async () => {
    const e = await window.deskmate.getEndpoint();
    const res = await fetch(e.base + ${JSON.stringify(route)}, {
      method: ${JSON.stringify(method)},
      headers: { Authorization: "Bearer " + e.token, "Content-Type": "application/json" },
      ${body === undefined ? "" : `body: ${JSON.stringify(JSON.stringify(body))},`}
    });
    return res.json();
  })()`);
  if (r?.code !== 0) {
    throw new Error(`API ${route} failed: ${JSON.stringify(r)}`);
  }
  return r.data;
}

async function waitUntil(
  check: () => Promise<boolean>,
  timeoutMs: number,
  label: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await wait(150);
  }
  throw new Error(`workspace-grant check timed out waiting for: ${label}`);
}

export async function runWorkspaceGrantCheck(
  win: BrowserWindow,
  services: {
    plugins: PluginService;
    settings: SettingsService;
    ui: UiService;
  },
  shot: (name: string) => Promise<void>,
): Promise<void> {
  const tmpRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "deskmate-workspace-grant-"),
  );
  const alphaDir = makeProjectDir(tmpRoot, "alpha-repo");
  const betaDir = makeProjectDir(tmpRoot, "beta-docs");
  const pluginDir = path.join(tmpRoot, "workspace-demo");

  try {
    await callApi(win, "POST", "/api/v1/projects/addProject", {
      path: alphaDir,
    });
    await callApi(win, "POST", "/api/v1/projects/addProject", {
      path: betaDir,
    });

    // 1. 造一个 v1.0.0 假插件：先只申请 workspace.files: "read"，后台暂不发请求
    fs.mkdirSync(path.join(pluginDir, "ui"), { recursive: true });
    const manifestV1 = {
      id: "workspace-demo",
      name: "Code Explorer",
      description: "Inspect local project files and Git status inside Deskmate",
      version: "1.0.0",
      engines: { deskmate: "^1.0" },
      main: "main.js",
      ui: "ui",
      permissions: {
        hosts: ["https://api.example.com"],
        workspace: { files: "read" },
      },
      contributes: {
        menu: [
          {
            id: "main",
            title: "Code Explorer",
            icon: "folder",
            page: "index.html",
          },
        ],
      },
    };
    fs.writeFileSync(
      path.join(pluginDir, "deskmate-plugin.json"),
      JSON.stringify(manifestV1, null, 2),
    );
    fs.writeFileSync(
      path.join(pluginDir, "main.js"),
      "export function activate() {}\n",
    );
    fs.writeFileSync(
      path.join(pluginDir, "ui/index.html"),
      '<!doctype html><meta charset="utf-8"><body style="margin:0;padding:24px;font:14px -apple-system,sans-serif">Code Explorer</body>',
    );
    gitInitCommit(pluginDir, "v1.0.0");

    const v1Staged = (await services.plugins.inspect(pluginDir, undefined)) as {
      token: string;
    };
    services.plugins.install(v1Staged.token);
    await wait(600);

    // 2. 推 v1.1.0：新增 workspace.git: "read"，并在 activate 里向两个项目发起授权请求
    const manifestV2 = {
      ...manifestV1,
      version: "1.1.0",
      permissions: {
        hosts: ["https://api.example.com"],
        workspace: { files: "read", git: "read" },
      },
    };
    fs.writeFileSync(
      path.join(pluginDir, "deskmate-plugin.json"),
      JSON.stringify(manifestV2, null, 2),
    );
    fs.writeFileSync(
      path.join(pluginDir, "main.js"),
      [
        "export async function activate() {",
        '  const res = await fetch("/__api/v1/workspace.projects");',
        "  const json = await res.json();",
        "  const projects = Array.isArray(json?.data) ? json.data : [];",
        "  for (const p of projects) {",
        '    void fetch("/__api/v1/workspace.request", {',
        '      method: "POST",',
        '      headers: { "content-type": "application/json" },',
        "      body: JSON.stringify({ project: p.id }),",
        "    }).catch(() => {});",
        "  }",
        "}",
        "",
      ].join("\n"),
    );
    gitCommit(pluginDir, "v1.1.0 add git workspace permission");

    // 3. 打开设置 → 插件详情，点击检查更新，验证审批卡上的工作区行与 git 标黄，深浅各截一张
    services.settings.patch({
      appearance: { palette: "graphite", mode: "dark" },
    });
    services.ui.openSettings("plugin:workspace-demo");
    await wait(800);
    const checkBtn = await centerOf(
      win,
      "[role='dialog'] button[data-plugin-check-upgrade]",
    );
    if (!checkBtn) throw new Error("check upgrade button not found");
    clickAt(win, checkBtn);
    await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `Boolean(document.querySelector('[data-staged-workspace]'))`,
        ),
      6000,
      "staged workspace row",
    );
    await win.webContents.executeJavaScript(`(() => {
      document.querySelector('[data-staged-workspace]')?.scrollIntoView({ block: "center" });
    })()`);
    await wait(400);

    const stagedState = (await win.webContents.executeJavaScript(`(() => ({
      blockMarked: Boolean(document.querySelector('[data-staged-workspace][data-staged-change="workspace"]')),
      filesPresent: Boolean(document.querySelector('[data-staged-workspace-cap="files"]')),
      filesMarked: Boolean(document.querySelector('[data-staged-workspace-cap="files"][data-staged-change="workspace"]')),
      gitMarked: Boolean(document.querySelector('[data-staged-workspace-cap="git"][data-staged-change="workspace"]')),
    }))()`)) as {
      blockMarked: boolean;
      filesPresent: boolean;
      filesMarked: boolean;
      gitMarked: boolean;
    };
    console.log(
      `WORKSPACE_GRANT staged=${JSON.stringify(stagedState)} (expect true, true, false, true)`,
    );
    if (
      !stagedState.blockMarked ||
      !stagedState.filesPresent ||
      stagedState.filesMarked ||
      !stagedState.gitMarked
    ) {
      throw new Error(
        `staged workspace assertion failed: ${JSON.stringify(stagedState)}`,
      );
    }
    await shot("staged-workspace-dark");

    services.settings.patch({
      appearance: { palette: "graphite", mode: "light" },
    });
    await wait(800);
    await shot("staged-workspace-light");

    // 4. 点同意安装更新，关闭设置，等待两张工作区授权卡弹出并排队（1/2）
    const approveBtn = await centerOf(win, "[data-staged-approve]");
    if (!approveBtn) throw new Error("staged approve button not found");
    clickAt(win, approveBtn);
    await wait(500);
    services.ui.closeSettings();
    await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `Boolean(document.querySelector('[data-workspace-grant-dialog]') && document.querySelector('[data-workspace-grant-queue="1/2"]'))`,
        ),
      8000,
      "two queued workspace grant cards",
    );

    services.settings.patch({
      appearance: { palette: "graphite", mode: "dark" },
    });
    await wait(800);
    const grantCardState = (await win.webContents.executeJavaScript(`(() => ({
      filesCap: Boolean(document.querySelector('[data-workspace-cap="files"]')),
      gitCap: Boolean(document.querySelector('[data-workspace-cap="git"]')),
      riskNote: Boolean(document.querySelector('[data-workspace-risk-note]')),
      queue: document.querySelector('[data-workspace-grant-queue]')?.getAttribute('data-workspace-grant-queue') ?? 'none',
    }))()`)) as {
      filesCap: boolean;
      gitCap: boolean;
      riskNote: boolean;
      queue: string;
    };
    console.log(`WORKSPACE_GRANT card=${JSON.stringify(grantCardState)}`);
    if (
      !grantCardState.filesCap ||
      !grantCardState.gitCap ||
      !grantCardState.riskNote ||
      grantCardState.queue !== "1/2"
    ) {
      throw new Error(
        `grant card assertion failed: ${JSON.stringify(grantCardState)}`,
      );
    }
    await shot("grant-card-dark");

    services.settings.patch({
      appearance: { palette: "graphite", mode: "light" },
    });
    await wait(800);
    await shot("grant-card-light");

    // 5. 真鼠标连续点允许两张卡，验证卡片依次关闭
    const allow1 = await centerOf(win, "[data-workspace-grant-allow]");
    if (!allow1) throw new Error("allow button 1 not found");
    clickAt(win, allow1);
    await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `Boolean(document.querySelector('[data-workspace-grant-dialog]')) && !document.querySelector('[data-workspace-grant-queue]')`,
        ),
      5000,
      "second grant card active",
    );
    const allow2 = await centerOf(win, "[data-workspace-grant-allow]");
    if (!allow2) throw new Error("allow button 2 not found");
    clickAt(win, allow2);
    await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `!document.querySelector('[data-workspace-grant-dialog]')`,
        ),
      5000,
      "grant dialog closed after answering all",
    );

    // 6. 打开设置 → 插件详情，截深浅两张授权列表
    services.settings.patch({
      appearance: { palette: "graphite", mode: "dark" },
    });
    services.ui.openSettings("plugin:workspace-demo");
    await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `document.querySelectorAll('[data-workspace-grant-row]').length === 2`,
        ),
      5000,
      "two workspace grant rows in settings",
    );
    await win.webContents.executeJavaScript(`(() => {
      document.querySelector('[data-plugin-workspace-grants]')?.scrollIntoView({ block: "center" });
    })()`);
    await wait(500);
    await shot("settings-grants-dark");

    services.settings.patch({
      appearance: { palette: "graphite", mode: "light" },
    });
    await wait(800);
    await shot("settings-grants-light");

    // 7. 真鼠标验证单项目撤销与一键全撤
    const revokeOneBtn = await centerOf(win, "[data-workspace-revoke]");
    if (!revokeOneBtn) throw new Error("single revoke button not found");
    clickAt(win, revokeOneBtn);
    await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `document.querySelectorAll('[data-workspace-grant-row]').length === 1`,
        ),
      5000,
      "one grant row remaining after single revoke",
    );
    const revokeAllBtn = await centerOf(win, "[data-workspace-revoke-all]");
    if (!revokeAllBtn) throw new Error("revoke all button not found");
    clickAt(win, revokeAllBtn);
    await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `Boolean(document.querySelector('[data-workspace-grants-empty]'))`,
        ),
      5000,
      "empty state after revoke all",
    );
    console.log("WORKSPACE_GRANT revoke single & all verified");
    services.ui.closeSettings();
    await wait(300);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}
