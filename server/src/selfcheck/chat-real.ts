import type { BrowserWindow } from "electron";
import { runChatLayoutCheck } from "./chat-layout-check.ts";

/**
 * 自查 --only=chat 加 DESKMATE_CHAT_REAL=1：接主人本机真的 codex（adr-017），像主人一样用：
 * 在输入框里打字、回车发出去；出了权限卡点第一个「允许」，出了提问表单每题选第一项再提交。
 * 一轮跑着时每隔几秒截一张，全程逐帧记间隔和长任务（看流式输出抖不抖、卡不卡）；最后把卡片全展开查一遍版面。
 */

type Shot = (name: string, from?: BrowserWindow) => Promise<void>;
type Call = (method: string, route: string, body?: unknown) => Promise<unknown>;

const VISIBLE = `(sel) => [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length > 0)`;

/** 页面里开始记帧和长任务 */
export const START_PROBE = `(() => {
  const p = (window.__probe = { deltas: [], long: [], shifts: 0, run: true });
  let last;
  const loop = (t) => { if (last !== undefined) p.deltas.push(t - last); last = t; if (p.run) requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) p.long.push(Math.round(e.duration)); }).observe({ type: "longtask", buffered: false }); } catch {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) p.shifts += e.value; }).observe({ type: "layout-shift", buffered: false }); } catch {}
  return true;
})()`;

export const STOP_PROBE = `(() => {
  const p = window.__probe; p.run = false;
  const sorted = [...p.deltas].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  return { frames: p.deltas.length, medianMs: +median.toFixed(1), p99Ms: +(sorted[Math.floor(sorted.length * 0.99)] ?? 0).toFixed(1), maxMs: +(sorted.at(-1) ?? 0).toFixed(1), slowFrames: p.deltas.filter((d) => d > 25).length, longTasks: p.long.length, longMax: Math.max(0, ...p.long), layoutShift: +p.shifts.toFixed(3) };
})()`;

/** 像主人一样在输入框里打字、回车 */
async function typeAndSend(win: BrowserWindow, text: string): Promise<boolean> {
  const ok = await win.webContents.executeJavaScript(`(() => {
    const ta = (${VISIBLE})("textarea");
    if (!ta || ta.disabled) return false;
    ta.focus();
    return true;
  })()`);
  if (!ok) return false;
  win.webContents.focus();
  win.webContents.insertText(text);
  await new Promise((r) => setTimeout(r, 200));
  win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Return" });
  win.webContents.sendInputEvent({ type: "char", keyCode: "\r" });
  win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Return" });
  return true;
}

/** 有卡片在等就答：权限点第一个允许；表单每个单选选第一项、多选勾第一项，再提交 */
async function answerCards(win: BrowserWindow): Promise<string | undefined> {
  return win.webContents.executeJavaScript(`(() => {
    const card = (${VISIBLE})("[data-ask-pending]");
    if (!card) return undefined;
    const allow = card.querySelector("[data-permission-kind^='allow']");
    if (allow) { allow.click(); return "permission"; }
    for (const fs of card.querySelectorAll("fieldset")) fs.querySelector("input")?.click();
    const submit = card.querySelector("[data-ask-submit]");
    setTimeout(() => submit?.click(), 300);
    return "form";
  })()`);
}

export async function runRealChat(
  win: BrowserWindow,
  projectId: string,
  call: Call,
  open: (id: string) => Promise<boolean>,
  shot: Shot,
  wait: (ms: number) => Promise<unknown>,
): Promise<void> {
  const s = (await call("POST", "/api/v1/sessions/createSession", {
    projectId,
    agent: "codex",
  })) as { id: string } | undefined;
  if (!s) return;
  console.log(`CHAT real opened: ${await open(s.id)}`);
  const status = async () =>
    (
      (await call("GET", "/api/v1/sessions/listSessions")) as
        | { id: string; status: string }[]
        | undefined
    )?.find((x) => x.id === s.id)?.status;
  for (let i = 0; i < 60 && (await status()) !== "ready"; i++) await wait(1000);
  console.log(`CHAT real status: ${await status()}`);
  await shot("real-0-ready");

  const prompts = [
    "Run `ls src` and `cat src/hello.ts` with the shell, then change greet to read the NAME environment variable (default world), run `node -e` to check it prints hello, and finish with a short Markdown summary that has a code block and a table.",
    "Before doing anything else, use your question tool to ask me two questions at once: a single choice (TypeScript or Go) and a multiple choice (macOS, Windows, Linux). After I answer, reply with one sentence.",
  ];
  for (const [n, prompt] of prompts.entries()) {
    await win.webContents.executeJavaScript(START_PROBE);
    console.log(`CHAT real sent ${n}: ${await typeAndSend(win, prompt)}`);
    let k = 0;
    let quiet = 0;
    for (let i = 0; i < 90; i++) {
      await wait(2000);
      const st = await status();
      const answered = await answerCards(win);
      if (answered) {
        console.log(`CHAT real answered ${answered}`);
        await shot(`real-${n + 1}-card-${k++}`);
      }
      if (i % 3 === 0) await shot(`real-${n + 1}-run-${k++}`);
      // 一轮结束后再等几秒：codex 的提问不挡住这一轮，答完它会接着说
      quiet = st === "ready" ? quiet + 1 : 0;
      if (quiet >= 3) break;
    }
    // 这一轮的工具调用：种类、状态、退出码（界面上「N 个失败」对不对，看这里）
    const detail = (await call(
      "GET",
      `/api/v1/sessions/getSession?id=${s.id}`,
    )) as { events?: { type: string; tool?: Record<string, unknown> }[] };
    const tools = new Map<unknown, Record<string, unknown>>();
    for (const e of detail?.events ?? [])
      if (e.type === "tool" && e.tool) {
        const { output: _o, append: _a, diffs, ...rest } = e.tool;
        const prev = tools.get(rest.id) ?? {};
        tools.set(rest.id, {
          ...prev,
          ...rest,
          ...(diffs ? { diffs: 1 } : {}),
        });
      }
    for (const t of tools.values())
      console.log(`CHAT tool ${JSON.stringify(t)}`);
    const frames = await win.webContents.executeJavaScript(STOP_PROBE);
    console.log(
      `FRAMES ${JSON.stringify({ label: `real-turn-${n + 1}`, ...frames })}`,
    );
    await shot(`real-${n + 1}-done`);
  }
  // 真 codex 给的卡片（命令、改文件、表格、提问）全展开，正常和最小窗口各查一遍有没有伸出对话区
  await runChatLayoutCheck(win, "real", shot, wait);
}
