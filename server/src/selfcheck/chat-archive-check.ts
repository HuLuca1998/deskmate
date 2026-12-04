import type { BrowserWindow } from "electron";
import type { SettingsService } from "../modules/settings/service.ts";
import { item } from "./chat-menu-check.ts";

/**
 * 自查 --only=chat 的归档（product.md 第 90 条 2026-12-04 追加）：侧栏对话菜单里点「归档」→ 侧栏不再列、
 * 开着的对话底部换成「已归档」条；点「查看全部」开「对话」页，切到「已归档」能找到它；点取消归档回到侧栏、输入框回来。
 * 每一步截图，记 CHAT archive 一行。
 */

type Shot = (name: string, from?: BrowserWindow) => Promise<void>;

export async function runChatArchiveCheck(
  win: BrowserWindow,
  settings: SettingsService,
  sessionId: string,
  open: (id: string) => Promise<boolean>,
  shot: Shot,
  wait: (ms: number) => Promise<unknown>,
): Promise<void> {
  const js = <T>(code: string) =>
    win.webContents.executeJavaScript(code) as Promise<T>;
  const has = (sel: string) =>
    js<boolean>(`Boolean(document.querySelector(${JSON.stringify(sel)}))`);
  const click = (sel: string) =>
    js<boolean>(
      `(() => { const b = document.querySelector(${JSON.stringify(sel)}); b?.click(); return Boolean(b); })()`,
    );
  const row = `[data-chat-session="${sessionId}"]`;
  settings.patch({ appearance: { palette: "graphite", mode: "dark" } });
  await open(sessionId);
  await wait(700);
  await js(
    `document.querySelector('${row}')?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))`,
  );
  await wait(400);
  const archived = await item(win, 1);
  await wait(900);
  const result: Record<string, unknown> = {
    archived,
    sidebarHidden: !(await has(row)),
    bar: await has("[data-chat-archived]"),
  };
  await shot("chat-archived-dark");

  result.viewAll = await click("[data-sessions-view-all]");
  await wait(900);
  await shot("chat-sessions-active-dark");
  settings.patch({ appearance: { palette: "graphite", mode: "light" } });
  result.tab = await click('[data-sessions-tab="archived"]');
  await wait(900);
  result.listed = await has(`[data-sessions-row="${sessionId}"]`);
  await shot("chat-sessions-archived-light");

  result.restore = await click(`[data-sessions-archive="${sessionId}"]`);
  await wait(900);
  result.backInSidebar = await has(row);
  result.goneFromArchived = !(await has(`[data-sessions-row="${sessionId}"]`));
  await open(sessionId);
  await wait(700);
  result.composerBack = !(await has("[data-chat-archived]"));
  console.log(`CHAT archive ${JSON.stringify(result)}`);
}
