import type { BrowserWindow } from "electron";
import { START_PROBE, STOP_PROBE } from "./chat-real.ts";

/**
 * 自查 --only=chat 的一段：面板开着时让假 agent 的「live」流一段正文、紧接着冒出权限卡（chat-agent.ts）。
 * 从发出去到卡片出来后一秒逐帧记：帧间隔、长任务、布局位移，还有每帧输入框和对话第一条的位置——
 * 正文在长、卡片冒出来时，它们不该被挤得跳一下；卡片出来后要整张露在视口里。
 */

type Shot = (name: string, from?: BrowserWindow) => Promise<void>;
type Call = (method: string, route: string, body?: unknown) => Promise<unknown>;

/** 每帧记输入框顶边和第一条的顶边相对上一帧挪了多少，记卡片第一次出现在哪一帧、是不是整张在视口里 */
const WATCH = `(() => {
  const w = (window.__watch = { run: true, frames: 0, inputMoves: 0, inputMax: 0, cardFrame: -1, cardInView: false });
  const pick = (sel) => [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length > 0);
  let lastInput;
  const loop = () => {
    w.frames++;
    const ta = pick("[data-chat-panel] textarea");
    const top = ta?.getBoundingClientRect().top;
    if (top !== undefined && lastInput !== undefined) {
      const d = Math.abs(top - lastInput);
      if (d > 0.5) w.inputMoves++;
      w.inputMax = Math.max(w.inputMax, d);
    }
    lastInput = top;
    const card = pick("[data-chat-panel] [data-ask-pending]");
    if (card && w.cardFrame < 0) w.cardFrame = w.frames;
    if (card) {
      const r = card.getBoundingClientRect();
      const feed = card.closest(".overflow-y-auto")?.getBoundingClientRect();
      w.cardInView = !!feed && r.top >= feed.top - 1 && r.bottom <= feed.bottom + 1;
    }
    if (w.run) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  return true;
})()`;

const UNWATCH = `(() => { const w = window.__watch; w.run = false; return { cardFrame: w.cardFrame, cardInView: w.cardInView, inputMoves: w.inputMoves, inputMaxPx: +w.inputMax.toFixed(1) }; })()`;

export async function runChatLiveCheck(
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
  console.log(`CHAT opened live: ${await open(s.id)}`);
  await wait(900);
  await win.webContents.executeJavaScript(START_PROBE);
  await win.webContents.executeJavaScript(WATCH);
  await call("POST", "/api/v1/sessions/sendPrompt", { id: s.id, text: "live" });
  // 正文约 400 字、6 字一推、每推隔 16ms：两秒多流完，再等卡片出来站稳
  await wait(4000);
  const watched = await win.webContents.executeJavaScript(UNWATCH);
  const frames = await win.webContents.executeJavaScript(STOP_PROBE);
  console.log(
    `FRAMES ${JSON.stringify({ label: "chat-live-card", ...frames, ...watched })}`,
  );
  await shot("chat-live-card-dark");
}
