import fs from "node:fs";
import path from "node:path";
import type { BrowserWindow, WebFrameMain } from "electron";
import type { SettingsService } from "../modules/settings/service.ts";
import {
  clickInFrame,
  clickTreeRow,
  findPluginFrame,
  measureFrameScroll,
  openSidebarPluginMenu,
  wait,
  waitUntil,
} from "./workspace-plugin-dom.ts";
import { buildAppSource } from "./workspace-plugin-fixture.ts";

/**
 * 步骤 4 与步骤 5：文件页预览（脏点、展开、文本高亮/行号、图片、二进制、大文件截断）与外部写盘实时刷新。
 */
export async function verifyFilesAndLiveRefresh(
  win: BrowserWindow,
  filesFrame: WebFrameMain,
  projectDir: string,
  settings: SettingsService,
  shot: (name: string) => Promise<void>,
): Promise<void> {
  const collapsedDot = (await filesFrame.executeJavaScript(`(() => {
    const srcRow = [...document.querySelectorAll('.tree-row')].find((el) => el.getAttribute('title') === 'src');
    return {
      found: Boolean(srcRow),
      expanded: srcRow?.getAttribute('aria-expanded'),
      hasDirtyDot: Boolean(srcRow?.querySelector('.tree-dirty-dot')),
    };
  })()`)) as { found: boolean; expanded: string | null; hasDirtyDot: boolean };
  console.log(
    `WORKSPACE_PLUGIN step4 collapsed src=${JSON.stringify(collapsedDot)}`,
  );
  if (
    !collapsedDot.found ||
    collapsedDot.expanded !== "false" ||
    !collapsedDot.hasDirtyDot
  ) {
    throw new Error(
      `collapsed dir dirty dot check failed: ${JSON.stringify(collapsedDot)}`,
    );
  }

  await clickTreeRow(win, filesFrame, "src");
  await waitUntil(
    async () =>
      Boolean(
        await filesFrame.executeJavaScript(
          `Boolean([...document.querySelectorAll('.tree-row')].find((el) => el.getAttribute('title') === 'src/app.ts'))`,
        ),
      ),
    5000,
    "src directory expanded",
  );

  await clickTreeRow(win, filesFrame, "src/app.ts");
  await waitUntil(
    async () =>
      Boolean(
        await filesFrame.executeJavaScript(
          `document.querySelectorAll('.code-line').length > 10 && document.querySelectorAll('.tok-kw').length > 0`,
        ),
      ),
    5000,
    "src/app.ts syntax highlight & line numbers",
  );
  const textCheck = await filesFrame.executeJavaScript(`(() => {
    const rows = [...document.querySelectorAll('.tree-row')];
    const byTitle = (t) => rows.find((el) => el.getAttribute('title') === t);
    return {
      codeLines: document.querySelectorAll('.code-line').length,
      lineNumbers: document.querySelectorAll('.code-ln').length,
      keywords: document.querySelectorAll('.tok-kw').length,
      appGitBadge: byTitle('src/app.ts')?.querySelector('.tree-badge')?.textContent?.trim() ?? null,
      stagedGitBadge: byTitle('src/staged.ts')?.querySelector('.tree-badge')?.textContent?.trim() ?? null,
      untrackedGitBadge: byTitle('src/untracked.ts')?.querySelector('.tree-badge')?.textContent?.trim() ?? null,
    };
  })()`);
  console.log(`WORKSPACE_PLUGIN step4 text & git=${JSON.stringify(textCheck)}`);
  await wait(400);
  await shot("files-dark");

  settings.patch({ appearance: { palette: "graphite", mode: "light" } });
  await wait(700);
  await shot("files-light");
  settings.patch({ appearance: { palette: "graphite", mode: "dark" } });
  await wait(500);

  await clickTreeRow(win, filesFrame, "assets");
  await waitUntil(
    async () =>
      Boolean(
        await filesFrame.executeJavaScript(
          `Boolean([...document.querySelectorAll('.tree-row')].find((el) => el.getAttribute('title') === 'assets/logo.png'))`,
        ),
      ),
    5000,
    "assets dir expanded",
  );
  await clickTreeRow(win, filesFrame, "assets/logo.png");
  await waitUntil(
    async () =>
      Boolean(
        await filesFrame.executeJavaScript(
          `(() => { const img = document.querySelector('img.img-preview'); return Boolean(img && img.complete && img.naturalWidth === 64 && img.naturalHeight === 64); })()`,
        ),
      ),
    5000,
    "image preview loaded 64x64",
  );
  console.log("WORKSPACE_PLUGIN step4 image preview ok (64x64)");

  await clickTreeRow(win, filesFrame, "data.bin");
  await waitUntil(
    async () =>
      Boolean(
        await filesFrame.executeJavaScript(
          `Boolean(document.querySelector('.empty-card') && document.querySelector('.empty-meta')?.textContent?.includes('data.bin'))`,
        ),
      ),
    5000,
    "binary file preview notice",
  );
  console.log("WORKSPACE_PLUGIN step4 binary file notice ok");

  await clickTreeRow(win, filesFrame, "big-log.txt");
  await waitUntil(
    async () =>
      Boolean(
        await filesFrame.executeJavaScript(
          `(() => { const w = document.querySelector('.warn-strip'); return Boolean(w && !w.hidden && (w.textContent?.trim().length ?? 0) > 10); })()`,
        ),
      ),
    8000,
    "large file truncated banner",
  );
  console.log("WORKSPACE_PLUGIN step4 large file truncation banner ok");

  // 步骤 5：实时刷新
  await clickTreeRow(win, filesFrame, "src/app.ts");
  await waitUntil(
    async () =>
      Boolean(
        await filesFrame.executeJavaScript(
          `document.body.textContent?.includes('unstaged-v2') ?? false`,
        ),
      ),
    5000,
    "src/app.ts reopened",
  );
  const scrollFrames = await measureFrameScroll(filesFrame, ".code-scroll");
  console.log(
    `FRAMES ${JSON.stringify({ label: "workspace-files-scroll", ...scrollFrames })}`,
  );

  const savedScroll = (await filesFrame.executeJavaScript(`(() => {
    const el = document.querySelector('.code-scroll');
    if (!el) return -1;
    el.scrollTop = 440;
    el.dispatchEvent(new Event('scroll'));
    return el.scrollTop;
  })()`)) as number;
  await wait(250);
  if (savedScroll < 300) {
    throw new Error(`failed to set non-zero scrollTop: ${savedScroll}`);
  }

  const tEdit = performance.now();
  fs.writeFileSync(
    path.join(projectDir, "src/app.ts"),
    buildAppSource("live-edited-v3"),
  );
  await waitUntil(
    async () =>
      Boolean(
        await filesFrame.executeJavaScript(
          `document.querySelector('.code-scroll')?.textContent?.includes('live-edited-v3') ?? false`,
        ),
      ),
    6000,
    "live refresh edited file content",
    30,
  );
  const editMs = Math.round(performance.now() - tEdit);
  const afterScroll = (await filesFrame.executeJavaScript(
    `document.querySelector('.code-scroll')?.scrollTop ?? -1`,
  )) as number;
  console.log(
    `WORKSPACE_PLUGIN step5 editMs=${editMs} scrollBefore=${savedScroll} scrollAfter=${afterScroll}`,
  );
  if (Math.abs(afterScroll - savedScroll) > 4) {
    throw new Error(
      `scroll position drifted on live refresh: ${savedScroll} -> ${afterScroll}`,
    );
  }

  const liveNewFile = path.join(projectDir, "src/live-created.ts");
  const tCreate = performance.now();
  fs.writeFileSync(liveNewFile, "export const liveCreated = true;\n");
  await waitUntil(
    async () =>
      Boolean(
        await filesFrame.executeJavaScript(`(() => {
          const row = [...document.querySelectorAll('.tree-row')]
            .find((el) => el.getAttribute('title') === 'src/live-created.ts');
          return Boolean(row && row.querySelector('.tree-badge'));
        })()`),
      ),
    6000,
    "live refresh created file with git badge",
    30,
  );
  console.log(
    `WORKSPACE_PLUGIN step5 createMs=${Math.round(performance.now() - tCreate)}`,
  );

  const tDelete = performance.now();
  fs.unlinkSync(liveNewFile);
  await waitUntil(
    async () =>
      Boolean(
        await filesFrame.executeJavaScript(
          `![...document.querySelectorAll('.tree-row')].some((el) => el.getAttribute('title') === 'src/live-created.ts')`,
        ),
      ),
    6000,
    "live refresh deleted file removed from tree",
    30,
  );
  console.log(
    `WORKSPACE_PLUGIN step5 deleteMs=${Math.round(performance.now() - tDelete)}`,
  );

  for (let round = 0; round < 2; round++) {
    for (const mode of ["icons", "hidden", "full"] as const) {
      settings.patch({ menu: { mode } });
      await wait(650);
    }
  }
}

/**
 * 步骤 6：Git 页（改动三组、点一项看 diff、深浅截图、历史翻页、分支/worktree/stash）。
 */
export async function verifyGitPage(
  win: BrowserWindow,
  gitMenuTitle: string,
  settings: SettingsService,
  shot: (name: string) => Promise<void>,
): Promise<void> {
  await openSidebarPluginMenu(win, gitMenuTitle);
  await waitUntil(
    async () => {
      const f = findPluginFrame(win, "git.html");
      if (!f) return false;
      return Boolean(
        await f
          .executeJavaScript(
            `Boolean(document.querySelector('.group-staged') && document.querySelector('.group-unstaged') && document.querySelector('.group-untracked'))`,
          )
          .catch(() => false),
      );
    },
    10000,
    "git page loaded with 3 change groups",
  );
  const gitFrame = findPluginFrame(win, "git.html");
  if (!gitFrame) throw new Error("git iframe missing");

  await clickInFrame(
    win,
    gitFrame,
    "git.html",
    `(() => {
      const row = document.querySelector('.group-unstaged .change-row');
      if (!row) return null;
      const r = row.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`,
    "unstaged diff item",
  );
  await waitUntil(
    async () =>
      Boolean(
        await gitFrame.executeJavaScript(
          `document.querySelectorAll('.diff-row.is-add').length > 0 && document.querySelectorAll('.diff-row.is-del').length > 0 && Boolean(document.querySelector('.diff-meta .stat-add')) && Boolean(document.querySelector('.diff-meta .stat-del'))`,
        ),
      ),
    5000,
    "inline diff rows and +N/-M meta stats rendered",
  );
  await wait(500);
  const diffMeta = await gitFrame.executeJavaScript(`({
    add: document.querySelector('.diff-meta .stat-add')?.textContent?.trim() ?? null,
    del: document.querySelector('.diff-meta .stat-del')?.textContent?.trim() ?? null,
  })`);
  console.log(`WORKSPACE_PLUGIN step6 diffMeta=${JSON.stringify(diffMeta)}`);
  await shot("git-diff-dark");

  settings.patch({ appearance: { palette: "graphite", mode: "light" } });
  await wait(700);
  await shot("git-diff-light");
  settings.patch({ appearance: { palette: "graphite", mode: "dark" } });
  await wait(500);

  await clickInFrame(
    win,
    gitFrame,
    "git.html",
    `(() => {
      const b = document.querySelectorAll('button[role="tab"]')[1];
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`,
    "git history tab",
  );
  await waitUntil(
    async () =>
      Boolean(
        await gitFrame.executeJavaScript(
          `document.querySelectorAll('.commit-row').length === 30 && Boolean(document.querySelector('.pager-ibtn'))`,
        ),
      ),
    5000,
    "git history first page 30 commits",
  );
  await clickInFrame(
    win,
    gitFrame,
    "git.html",
    `(() => {
      const b = document.querySelector('.pager-ibtn');
      if (!b) return null;
      b.scrollIntoView({ block: 'center' });
      const r = b.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`,
    "git history load more",
  );
  await waitUntil(
    async () =>
      Boolean(
        await gitFrame.executeJavaScript(
          `document.querySelectorAll('.commit-row').length >= 34 && !document.querySelector('.pager-ibtn')`,
        ),
      ),
    5000,
    "git history second page loaded",
  );

  await clickInFrame(
    win,
    gitFrame,
    "git.html",
    `(() => {
      const b = document.querySelectorAll('button[role="tab"]')[2];
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`,
    "git refs tab",
  );
  const refsCheck = (await gitFrame.executeJavaScript(`(() => {
    const txt = document.querySelector('.git-left-body')?.textContent ?? '';
    return {
      hasMain: txt.includes('main'),
      hasFeatureBranch: txt.includes('feature/demo'),
      hasWorktree: txt.includes('wt-feature'),
      hasStash: txt.includes('wip: demo stash'),
    };
  })()`)) as Record<string, boolean>;
  console.log(`WORKSPACE_PLUGIN step6 refs=${JSON.stringify(refsCheck)}`);
  if (!Object.values(refsCheck).every(Boolean)) {
    throw new Error(
      `git refs/worktree/stash check failed: ${JSON.stringify(refsCheck)}`,
    );
  }
}
