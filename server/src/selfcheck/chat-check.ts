import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BrowserWindow } from "electron";
import type { SettingsService } from "../modules/settings/service.ts";
import { HELLO_BEFORE } from "../testing/chat-agent.ts";
import { runChatArchiveCheck } from "./chat-archive-check.ts";
import { runChatLayoutCheck } from "./chat-layout-check.ts";
import { runChatLiveCheck } from "./chat-live-check.ts";
import { runChatLongCheck } from "./chat-long-check.ts";
import { runChatMenuCheck } from "./chat-menu-check.ts";
import { runRealChat } from "./chat-real.ts";
import { runFocusCheck } from "./focus-check.ts";

/**
 * 自查 --only=chat：对话面板（adr-017）。自查态下 agent 是进程内的假 agent（testing/chat-agent.ts），
 * 演一段固定的戏。经本机接口加一个临时项目（git 仓库、带 AGENTS.md），开三个对话：
 * 「demo」跑完一整轮（思考、任务清单、命令组、改文件、正文），「ask」停在提问表单，「perm」停在权限卡；
 * 再用侧栏的对话行把它们开成面板，深浅主题各截一张，量命令组展开收起的帧；再过一遍侧栏的项目菜单（chat-menu-check.ts）、归档（chat-archive-check.ts），面板开着时流正文、冒出权限卡量布局（chat-live-check.ts），最后攒一个几百轮的长对话量滚动、缩到最小窗口截图（chat-long-check.ts）。
 */

type Shot = (name: string, from?: BrowserWindow) => Promise<void>;

/** 临时项目：一个 git 仓库，带说明文件，环境信息里看得到分支和 AGENTS.md */
function demoProject(): string {
  const dir = path.join(
    os.tmpdir(),
    `deskmate-shots-chat-${process.pid}`,
    "hello-app",
  );
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "AGENTS.md"), "# hello-app\n");
  fs.writeFileSync(path.join(dir, "src", "hello.ts"), HELLO_BEFORE);
  try {
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  } catch {
    // 没装 git 也照样能截，只是环境里少了分支
  }
  return dir;
}

/** 在页面里调本机接口，返回 data；失败打出来并返回 undefined */
async function call(
  win: BrowserWindow,
  method: string,
  route: string,
  body?: unknown,
): Promise<unknown> {
  const r = await win.webContents.executeJavaScript(`(async () => {
    const e = await window.deskmate.getEndpoint();
    const r = await fetch(e.base + ${JSON.stringify(route)}, {
      method: ${JSON.stringify(method)},
      headers: { Authorization: "Bearer " + e.token, "Content-Type": "application/json" },
      ${body === undefined ? "" : `body: ${JSON.stringify(JSON.stringify(body))},`}
    });
    return r.json();
  })()`);
  if (r?.code !== 0) {
    console.log(`CHAT ${route} failed: ${JSON.stringify(r).slice(0, 300)}`);
    return undefined;
  }
  return r.data;
}

/** 点侧栏里那个对话的行，把它开成面板 */
async function open(win: BrowserWindow, id: string): Promise<boolean> {
  return win.webContents.executeJavaScript(`(() => {
    const b = document.querySelector('[data-chat-session="${id}"]');
    b?.click();
    return Boolean(b);
  })()`);
}

/** 开着的那个对话面板里的元素（dockview 把没在前面的面板留在页面里，挑看得见的） */
const VISIBLE = `(sel) => [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length > 0)`;

export async function runChatCheck(
  win: BrowserWindow,
  services: { settings: SettingsService },
  shot: Shot,
  wait: (ms: number) => Promise<unknown>,
): Promise<void> {
  const added = (await call(win, "POST", "/api/v1/projects/addProject", {
    path: demoProject(),
  })) as { project?: { id: string } } | undefined;
  const projectId = added?.project?.id;
  if (!projectId) return;
  await runFocusCheck(win, wait);
  if (process.env.DESKMATE_CHAT_REAL) {
    await runRealChat(
      win,
      projectId,
      (m, r, b) => call(win, m, r, b),
      (id) => open(win, id),
      shot,
      wait,
    );
    return;
  }

  const ids: Record<string, string> = {};
  for (const prompt of ["perm", "ask", "demo"]) {
    const s = (await call(win, "POST", "/api/v1/sessions/createSession", {
      projectId,
      agent: "codex",
    })) as { id: string } | undefined;
    if (!s) return;
    ids[prompt] = s.id;
    await wait(300);
    await call(win, "POST", "/api/v1/sessions/sendPrompt", {
      id: s.id,
      text: prompt,
    });
  }
  // demo 一轮约两秒（思考停顿 + 正文一小段一小段地来）
  await wait(3500);
  const statuses = (await call(win, "GET", "/api/v1/sessions/listSessions")) as
    | { id: string; title: string; status: string }[]
    | undefined;
  console.log(
    `CHAT sessions ${statuses?.map((s) => `${s.title}:${s.status}`).join(", ")}`,
  );

  const demo = ids.demo ?? "";
  console.log(`CHAT opened demo: ${await open(win, demo)}`);
  await wait(1200);

  // 量帧：命令组（「已运行 3 个命令」）展开、收起各三次，逐帧记间隔（docs/rules/08-motion.md §2，看 slowFrames）；
  // 收起后还在底上，「回到底部」按钮该藏着（toBottom: hidden）
  const frames = await win.webContents.executeJavaScript(`(async () => {
    const pick = ${VISIBLE};
    const deltas = [];
    let last, run = true;
    const loop = (t) => { if (last !== undefined) deltas.push(t - last); last = t; if (run) requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    for (let i = 0; i < 6; i++) { pick("[data-tool-group]")?.click(); await new Promise((r) => setTimeout(r, 450)); }
    run = false;
    const sorted = [...deltas].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    await new Promise((r) => setTimeout(r, 600));
    const toBottom = pick("[data-to-bottom]")?.dataset.toBottom;
    return { found: Boolean(pick("[data-tool-group]")), toBottom, frames: deltas.length, medianMs: +median.toFixed(1), maxMs: +(sorted.at(-1) ?? 0).toFixed(1), slowFrames: deltas.filter((d) => d > median * 1.5).length };
  })()`);
  console.log(
    `FRAMES ${JSON.stringify({ label: "chat-tool-group", ...frames })}`,
  );

  // 内容一直在长时还跟着底：每帧加一截，再在「拉到底」的滚动事件到之前又加一截（流式输出、卡片展开就是这样），
  // 结束时离底该是 0、按钮藏着。只看离底多远的旧判断在这里会松开（gap 变大、toBottom: shown）
  const grow = await win.webContents.executeJavaScript(`(async () => {
    const pick = ${VISIBLE};
    const feed = pick("[data-chat-panel] .overflow-y-auto");
    const content = feed?.firstElementChild;
    if (!content) return { found: false };
    const spacers = [];
    const add = () => { const d = document.createElement("div"); d.style.height = "160px"; content.appendChild(d); spacers.push(d); };
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      add();
      setTimeout(add, 0);
    }
    await new Promise((r) => setTimeout(r, 400));
    const gap = Math.round(feed.scrollHeight - feed.scrollTop - feed.clientHeight);
    const toBottom = pick("[data-to-bottom]")?.dataset.toBottom;
    for (const d of spacers) d.remove();
    await new Promise((r) => setTimeout(r, 300));
    return { found: true, gap, toBottom, after: pick("[data-to-bottom]")?.dataset.toBottom };
  })()`);
  console.log(`CHAT follow-grow ${JSON.stringify(grow)}`);

  for (const mode of ["dark", "light"] as const) {
    services.settings.patch({ appearance: { palette: "graphite", mode } });
    await wait(900);
    await shot(`chat-demo-${mode}`);
  }
  // 往上翻到开头：思考、任务清单、展开的命令组。等展开播完再翻：同一刻翻的话，
  // 卡片还在长、对话还跟着底，会被拉回底部（截出来的不是开头）
  await win.webContents.executeJavaScript(
    `(${VISIBLE})("[data-tool-group]")?.click()`,
  );
  await wait(700);
  await win.webContents.executeJavaScript(`(() => {
    const feed = (${VISIBLE})("[data-tool-group]")?.closest(".overflow-y-auto");
    if (feed) feed.scrollTop = 0;
  })()`);
  await wait(500);
  await shot("chat-demo-light-top");

  // 右上角的环境信息
  await win.webContents.executeJavaScript(
    `(${VISIBLE})("button[aria-pressed]")?.click()`,
  );
  await wait(900);
  await shot("chat-env-light");
  await win.webContents.executeJavaScript(
    `(${VISIBLE})("button[aria-pressed]")?.click()`,
  );
  await runChatLayoutCheck(win, "demo", shot, wait);

  for (const [name, mode] of [
    ["ask", "light"],
    ["perm", "dark"],
  ] as const) {
    services.settings.patch({ appearance: { palette: "graphite", mode } });
    console.log(`CHAT opened ${name}: ${await open(win, ids[name] ?? "")}`);
    await wait(1200);
    await shot(`chat-${name}-${mode}`);
    await runChatLayoutCheck(win, name, shot, wait);
  }
  // 换成英文再看一遍：权限按钮、配置胶囊、环境信息里 agent 给的字都按主人的语言来
  const language = services.settings.get().language;
  services.settings.patch({ language: "en-US" });
  await wait(900);
  await shot("chat-perm-dark-en");
  console.log(`CHAT opened demo: ${await open(win, demo)}`);
  await wait(900);
  await win.webContents.executeJavaScript(
    `(${VISIBLE})("button[aria-pressed]")?.click()`,
  );
  await wait(900);
  await shot("chat-env-dark-en");
  await win.webContents.executeJavaScript(
    `(${VISIBLE})("button[aria-pressed]")?.click()`,
  );
  services.settings.patch({ language });
  // 答过的权限卡：点「允许一次」，卡片收成一行摘要，再查一遍版面
  console.log(`CHAT opened perm: ${await open(win, ids.perm ?? "")}`);
  await wait(900);
  await win.webContents.executeJavaScript(
    `(${VISIBLE})('[data-permission-kind="allow_once"]')?.click()`,
  );
  await wait(1200);
  await runChatLayoutCheck(win, "perm-answered", shot, wait);
  await runChatMenuCheck(win, services.settings, demo, shot, wait);
  await runChatArchiveCheck(
    win,
    services.settings,
    demo,
    (id) => open(win, id),
    shot,
    wait,
  );
  services.settings.patch({
    appearance: { palette: "graphite", mode: "dark" },
  });
  await runChatLiveCheck(
    win,
    projectId,
    (m, r, b) => call(win, m, r, b),
    (id) => open(win, id),
    shot,
    wait,
    (mode) =>
      services.settings.patch({ appearance: { palette: "graphite", mode } }),
  );
  await runChatLongCheck(
    win,
    services.settings,
    projectId,
    (m, r, b) => call(win, m, r, b),
    (id) => open(win, id),
    shot,
    wait,
  );
}
