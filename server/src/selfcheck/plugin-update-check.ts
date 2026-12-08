import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BrowserWindow } from "electron";
import type { PluginService } from "../modules/plugins/service.ts";
import type { SettingsService } from "../modules/settings/service.ts";
import type { UiService } from "../modules/ui/service.ts";

/**
 * 自查（--shots=<目录> --only=plugin-update）：
 * 1. 用本地 git 仓库装旧版插件（lyrics v1.0.0 与 monitor v1.0.0），删掉 monitor 源仓库以验证「查更新失败安静标出」；
 * 2. lyrics 推一个不加权限的新提交（v1.1.0），打开插件市场核对版本号、有新版本标、全部更新按钮，深浅各截一张；
 * 3. 真鼠标点「全部更新」，核对直接更新到 v1.1.0 且不弹审批卡，深浅各截一张；
 * 4. lyrics 再推一个多要权限的新提交（v1.2.0，新增 hosts 与 media），点重查 → 点更新，
 *    核对卡片内展开审批卡并标黄新权限，深浅各截一张；
 * 5. 真鼠标点审批卡同意，核对升到 v1.2.0；再量一次切页 FRAMES。
 */
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "Deskmate Selfcheck",
  GIT_AUTHOR_EMAIL: "selfcheck@deskmate.local",
  GIT_COMMITTER_NAME: "Deskmate Selfcheck",
  GIT_COMMITTER_EMAIL: "selfcheck@deskmate.local",
};

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    env: GIT_ENV,
    encoding: "utf8",
  }).trim();
}

function gitInitCommit(dir: string, message: string): string {
  git(dir, ["init", "-b", "main"]);
  return gitCommit(dir, message);
}

function gitCommit(dir: string, message: string): string {
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", message]);
  return git(dir, ["rev-parse", "HEAD"]);
}

function writeManifest(dir: string, manifest: Record<string, unknown>): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "deskmate-plugin.json"),
    JSON.stringify(manifest, null, 2),
  );
}

function clickAt(win: BrowserWindow, pt: { x: number; y: number }): void {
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
  win.webContents.sendInputEvent({ type: "mouseMove", x: 620, y: 80 });
}

async function centerOf(
  win: BrowserWindow,
  selector: string,
): Promise<{ x: number; y: number } | null> {
  return win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
  })()`);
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
  throw new Error(`plugin-update check timed out waiting for: ${label}`);
}

function installedVersionOf(
  plugins: PluginService,
  id: string,
): { version?: string; commit?: string } {
  const raw = plugins.list().plugins as Array<{
    id?: string;
    commit?: string;
    manifest?: { version?: string };
  }>;
  const hit = raw.find((p) => p.id === id);
  return { version: hit?.manifest?.version, commit: hit?.commit };
}

export async function runPluginUpdateCheck(
  win: BrowserWindow,
  services: {
    plugins: PluginService;
    settings: SettingsService;
    ui: UiService;
  },
  shot: (name: string) => Promise<void>,
): Promise<void> {
  const tmpRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "deskmate-plugin-update-"),
  );
  const lyricsRepo = path.join(tmpRoot, "lyrics-repo");
  const monitorRepo = path.join(tmpRoot, "monitor-repo");

  try {
    // 1. 造两个本地 git 仓库当市场插件来源：lyrics v1.0.0 与 monitor v1.0.0
    const lyricsBase = {
      id: "lyrics",
      name: "Lyrics",
      description: "Local selfcheck fixture for market version and update UI",
      version: "1.0.0",
      engines: { deskmate: "^1.0" },
      permissions: { hosts: [] as string[], media: false },
      contributes: {},
    };
    writeManifest(lyricsRepo, lyricsBase);
    gitInitCommit(lyricsRepo, "v1.0.0");

    const monitorBase = {
      id: "monitor",
      name: "Resource Monitor",
      description:
        "Local selfcheck fixture whose remote disappears after install",
      version: "1.0.0",
      engines: { deskmate: "^1.0" },
      permissions: { hosts: [] as string[] },
      contributes: {},
    };
    writeManifest(monitorRepo, monitorBase);
    gitInitCommit(monitorRepo, "v1.0.0");

    const stagedLyrics = (await services.plugins.inspect(
      lyricsRepo,
      undefined,
    )) as { token: string };
    services.plugins.install(stagedLyrics.token);
    const stagedMonitor = (await services.plugins.inspect(
      monitorRepo,
      undefined,
    )) as { token: string };
    services.plugins.install(stagedMonitor.token);
    await wait(500);

    // 删掉 monitor 源仓库模拟远端不可达，验证卡片安静提示；lyrics 推不加权限的 v1.1.0
    fs.rmSync(monitorRepo, { recursive: true, force: true });
    writeManifest(lyricsRepo, { ...lyricsBase, version: "1.1.0" });
    const v11Commit = gitCommit(lyricsRepo, "v1.1.0 minor fix");

    // 2. 打开设置 → 插件市场，等检查完成，断言版本号、有新版本、全部更新钮、monitor 静默失败提示
    services.settings.patch({
      appearance: { palette: "graphite", mode: "dark" },
    });
    services.ui.openSettings("market");
    await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `Boolean(document.querySelector('[data-market-update-all]') && document.querySelector('[data-market-card="lyrics"] [data-plugin-update-status="update-available"]') && document.querySelector('[data-plugin-check-error="monitor"]'))`,
        ),
      10_000,
      "market update available & quiet check error",
    );
    await wait(400);

    const availState = (await win.webContents.executeJavaScript(`(() => ({
      lyricsVersion: document.querySelector('[data-market-card="lyrics"] [data-market-version]')?.getAttribute('data-market-version'),
      monitorVersion: document.querySelector('[data-market-card="monitor"] [data-market-version]')?.getAttribute('data-market-version'),
      updateAllCount: document.querySelector('[data-market-update-all]')?.textContent?.trim(),
      hasMonitorCheckError: Boolean(document.querySelector('[data-plugin-check-error="monitor"]')),
    }))()`)) as {
      lyricsVersion: string | null;
      monitorVersion: string | null;
      updateAllCount: string | null;
      hasMonitorCheckError: boolean;
    };
    console.log(
      `PLUGIN_UPDATE available=${JSON.stringify(availState)} (expect 1.0.0, 1.0.0, 1, true)`,
    );
    if (
      availState.lyricsVersion !== "1.0.0" ||
      availState.monitorVersion !== "1.0.0" ||
      availState.updateAllCount !== "1" ||
      !availState.hasMonitorCheckError
    ) {
      throw new Error(
        `market available assertion failed: ${JSON.stringify(availState)}`,
      );
    }
    await shot("market-available-dark");

    services.settings.patch({
      appearance: { palette: "graphite", mode: "light" },
    });
    await wait(800);
    await shot("market-available-light");

    // 3. 真鼠标点「全部更新」，不弹审批卡直接更新到 v1.1.0
    services.settings.patch({
      appearance: { palette: "graphite", mode: "dark" },
    });
    await wait(500);
    const updateAllBtn = await centerOf(win, "[data-market-update-all]");
    if (!updateAllBtn) throw new Error("update all button not found");
    clickAt(win, updateAllBtn);

    await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `document.querySelector('[data-market-card="lyrics"] [data-market-version]')?.getAttribute('data-market-version') === '1.1.0' && !document.querySelector('[data-market-update-all]')`,
        ),
      10_000,
      "lyrics updated to 1.1.0",
    );
    await wait(450);

    const afterV11 = installedVersionOf(services.plugins, "lyrics");
    console.log(
      `PLUGIN_UPDATE afterUpdateAll=${JSON.stringify(afterV11)} expectedCommit=${v11Commit.slice(0, 7)}`,
    );
    if (afterV11.version !== "1.1.0" || afterV11.commit !== v11Commit) {
      throw new Error(
        `plugin service version mismatch after updateAll: ${JSON.stringify(afterV11)}`,
      );
    }
    await shot("market-updated-dark");

    services.settings.patch({
      appearance: { palette: "graphite", mode: "light" },
    });
    await wait(800);
    await shot("market-updated-light");

    // 4. 推一个多要权限的 v1.2.0（新增 hosts 和 media），点重查 → 点单卡片更新 → 卡片内出审批卡
    services.settings.patch({
      appearance: { palette: "graphite", mode: "dark" },
    });
    await wait(500);
    writeManifest(lyricsRepo, {
      ...lyricsBase,
      version: "1.2.0",
      permissions: { hosts: ["https://api.example.com"], media: true },
    });
    const v12Commit = gitCommit(lyricsRepo, "v1.2.0 add host and media");

    const recheckBtn = await centerOf(win, "[data-market-recheck]");
    if (!recheckBtn) throw new Error("recheck button not found");
    clickAt(win, recheckBtn);

    await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `Boolean(document.querySelector('[data-market-update="lyrics"]'))`,
        ),
      10_000,
      "v1.2.0 update button visible after recheck",
    );
    await wait(300);

    const updateOneBtn = await centerOf(win, '[data-market-update="lyrics"]');
    if (!updateOneBtn) throw new Error("single update button not found");
    clickAt(win, updateOneBtn);

    await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `Boolean(document.querySelector('[data-market-card="lyrics"] [data-staged-approve]') && document.querySelector('[data-market-card="lyrics"] [data-plugin-update-status="review"]'))`,
        ),
      10_000,
      "staged review card expanded inside lyrics market card",
    );
    await win.webContents.executeJavaScript(`(() => {
      document.querySelector('[data-market-card="lyrics"]')?.scrollIntoView({ block: "start" });
    })()`);
    await wait(450);

    await shot("market-review-dark");

    services.settings.patch({
      appearance: { palette: "graphite", mode: "light" },
    });
    await wait(800);
    await shot("market-review-light");

    // 5. 点审批卡同意，验证升到 v1.2.0
    services.settings.patch({
      appearance: { palette: "graphite", mode: "dark" },
    });
    await wait(500);
    const approveBtn = await centerOf(
      win,
      '[data-market-card="lyrics"] [data-staged-approve]',
    );
    if (!approveBtn) throw new Error("staged approve button not found");
    clickAt(win, approveBtn);

    await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `document.querySelector('[data-market-card="lyrics"] [data-market-version]')?.getAttribute('data-market-version') === '1.2.0' && !document.querySelector('[data-staged-approve]')`,
        ),
      10_000,
      "lyrics approved and updated to 1.2.0",
    );
    const afterV12 = installedVersionOf(services.plugins, "lyrics");
    console.log(
      `PLUGIN_UPDATE afterApprove=${JSON.stringify(afterV12)} expectedCommit=${v12Commit.slice(0, 7)}`,
    );
    if (afterV12.version !== "1.2.0" || afterV12.commit !== v12Commit) {
      throw new Error(
        `plugin service version mismatch after approve: ${JSON.stringify(afterV12)}`,
      );
    }

    // 6. 等审批后的后台重查落定，再量帧：在设置里切换「插件市场」与「插件详情」，记逐帧耗时（08-motion §2）
    await wait(900);
    const frames = await win.webContents.executeJavaScript(`(async () => {
      const marketBtn = document.querySelector('[role="dialog"] nav button[aria-current="page"]');
      const navBtns = [...document.querySelectorAll('[role="dialog"] nav button')];
      const pluginsBtn = navBtns.find((b) => b.textContent?.includes("Lyrics"));
      // 预热一次切页，避开首次挂载的异步查询抖动
      pluginsBtn?.click();
      await new Promise((r) => setTimeout(r, 350));
      marketBtn?.click();
      await new Promise((r) => setTimeout(r, 350));
      const deltas = [];
      let last;
      let run = true;
      const loop = (t) => { if (last !== undefined) deltas.push(t - last); last = t; if (run) requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
      for (let i = 0; i < 6; i++) {
        (i % 2 === 0 ? pluginsBtn : marketBtn)?.click();
        await new Promise((r) => setTimeout(r, 320));
      }
      run = false;
      const sorted = [...deltas].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
      return {
        frames: deltas.length,
        medianMs: +median.toFixed(1),
        maxMs: +(sorted.at(-1) ?? 0).toFixed(1),
        slowFrames: deltas.filter((d) => d > median * 1.5).length,
      };
    })()`);
    console.log(
      `FRAMES ${JSON.stringify({ label: "market-tab-switch", ...frames })}`,
    );

    services.ui.closeSettings();
    await wait(300);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}
