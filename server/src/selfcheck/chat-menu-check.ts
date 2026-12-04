import type { BrowserWindow } from "electron";
import type { SettingsService } from "../modules/settings/service.ts";

/**
 * 自查 --only=chat 的后半段：侧栏「项目」区块（client/src/components/shell/project-menu.tsx）。
 * 右键对话行开操作菜单、点「重命名」开改名框、点删除开确认框；换到仅图标档点开浮层，量浮层弹出的帧。
 * 每一步都截一张，看完按 Esc 关掉。
 */

type Shot = (name: string, from?: BrowserWindow) => Promise<void>;

const js = (win: BrowserWindow, code: string) =>
  win.webContents.executeJavaScript(code) as Promise<unknown>;

/** 按 Esc（Base UI 的菜单、对话框都听 keydown） */
const esc = (win: BrowserWindow) =>
  js(
    win,
    `document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })) ?? true`,
  );

/** 点菜单里第 n 项（0 起） */
export const item = (win: BrowserWindow, n: number) =>
  js(
    win,
    `(() => { const i = document.querySelectorAll("[data-slot='dropdown-menu-item']")[${n}]; i?.click(); return Boolean(i); })()`,
  );

export async function runChatMenuCheck(
  win: BrowserWindow,
  settings: SettingsService,
  sessionId: string,
  shot: Shot,
  wait: (ms: number) => Promise<unknown>,
): Promise<void> {
  settings.patch({ appearance: { palette: "graphite", mode: "dark" } });
  await wait(900);
  const row = `document.querySelector('[data-chat-session="${sessionId}"]')`;
  const menu = await js(
    win,
    `(() => { const b = ${row}; b?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); return Boolean(b); })()`,
  );
  await wait(500);
  console.log(`CHAT menu session: ${menu}`);
  await shot("chat-menu-session-dark");

  console.log(`CHAT menu rename: ${await item(win, 0)}`);
  await wait(600);
  await shot("chat-menu-rename-dark");
  await esc(win);
  await wait(500);

  await js(
    win,
    `${row}?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))`,
  );
  await wait(400);
  // 菜单：重命名、归档、删除
  console.log(`CHAT menu delete: ${await item(win, 2)}`);
  await wait(600);
  settings.patch({ appearance: { palette: "graphite", mode: "light" } });
  await wait(900);
  await shot("chat-menu-delete-light");
  await esc(win);
  await wait(500);

  // 仅图标档：点项目按钮，浮层弹出时逐帧记间隔
  settings.patch({ menu: { mode: "icons" } });
  await wait(900);
  const frames = await js(
    win,
    `(async () => {
      const b = [...document.querySelectorAll("button[aria-expanded]")].find((e) => e.querySelector(".lucide-folder-kanban"));
      const deltas = [];
      let last, run = true;
      const loop = (t) => { if (last !== undefined) deltas.push(t - last); last = t; if (run) requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
      for (let i = 0; i < 5; i++) { b?.click(); await new Promise((r) => setTimeout(r, 400)); }
      run = false;
      const sorted = [...deltas].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
      return { found: Boolean(b), frames: deltas.length, medianMs: +median.toFixed(1), maxMs: +(sorted.at(-1) ?? 0).toFixed(1), slowFrames: deltas.filter((d) => d > median * 1.5).length };
    })()`,
  );
  console.log(
    `FRAMES ${JSON.stringify({ label: "chat-menu-popover", ...(frames as object) })}`,
  );
  await wait(500);
  await shot("chat-menu-compact-light");
  await esc(win);
  settings.patch({ menu: { mode: "full" } });
  await wait(600);
}
