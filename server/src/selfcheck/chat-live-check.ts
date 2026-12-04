import type { BrowserWindow } from "electron";
import { START_PROBE, STOP_PROBE } from "./chat-real.ts";

/**
 * 自查 --only=chat 的一段：面板开着时让假 agent 的「live」流一段正文、紧接着冒出权限卡（chat-agent.ts）。
 * 从发出去到卡片出来后一秒逐帧记：帧间隔、长任务、布局位移，还有每帧输入框和对话第一条的位置——
 * 正文在长、卡片冒出来时，它们不该被挤得跳一下；卡片出来后要整张露在视口里。
 * 同时另一个对话也在流、也要权限；最后主人停掉这一轮，再量一次卡片收起那一刻。
 */

type Shot = (name: string, from?: BrowserWindow) => Promise<void>;
type Call = (method: string, route: string, body?: unknown) => Promise<unknown>;

/** 每帧记输入框顶边和第一条的顶边相对上一帧挪了多少，记卡片、钉住的计划第一次出现在哪一帧，卡片是不是整张在视口里，慢帧落在哪几帧 */
const WATCH = `(() => {
  const w = (window.__watch = { run: true, frames: 0, inputMoves: 0, inputMax: 0, cardFrame: -1, cardInView: false, planFrame: -1, slowAt: [] });
  const pick = (sel) => [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length > 0);
  let lastInput;
  let lastT;
  const loop = (t) => {
    w.frames++;
    if (lastT !== undefined && t - lastT > 25) w.slowAt.push(w.frames);
    lastT = t;
    if (w.planFrame < 0 && pick("[data-chat-panel] [data-pinned-plan]")) w.planFrame = w.frames;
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

const UNWATCH = `(() => { const w = window.__watch; w.run = false; return { cardFrame: w.cardFrame, cardInView: w.cardInView, planFrame: w.planFrame, slowAt: w.slowAt, inputMoves: w.inputMoves, inputMaxPx: +w.inputMax.toFixed(1) }; })()`;

export async function runChatLiveCheck(
  win: BrowserWindow,
  projectId: string,
  call: Call,
  open: (id: string) => Promise<boolean>,
  shot: Shot,
  wait: (ms: number) => Promise<unknown>,
  mode: (m: "dark" | "light") => void,
): Promise<void> {
  const make = async () =>
    (
      (await call("POST", "/api/v1/sessions/createSession", {
        projectId,
        agent: "codex",
      })) as { id: string } | undefined
    )?.id;
  // 两个对话同时流、同时要权限：看得见的那个不该被另一个的推送挤动
  const id = await make();
  const other = await make();
  if (!id || !other) return;
  console.log(`CHAT opened live: ${await open(id)}`);
  await wait(900);
  const measure = async (label: string, ms: number) => {
    await wait(ms);
    const watched = await win.webContents.executeJavaScript(UNWATCH);
    const frames = await win.webContents.executeJavaScript(STOP_PROBE);
    console.log(`FRAMES ${JSON.stringify({ label, ...frames, ...watched })}`);
  };
  const probe = async () => {
    await win.webContents.executeJavaScript(START_PROBE);
    await win.webContents.executeJavaScript(WATCH);
  };
  await probe();
  for (const s of [id, other])
    await call("POST", "/api/v1/sessions/sendPrompt", { id: s, text: "live" });
  // 正文约 400 字、6 字一推、每推隔 16ms：一秒多流完，再等卡片出来站稳
  await measure("chat-live-card", 4000);
  await shot("chat-live-card-dark");
  // 这一轮还在等权限：计划钉在输入框上方，对话里那张先不画
  const plans = `(() => { const v = (s) => [...document.querySelectorAll("[data-chat-panel] " + s)].filter((e) => e.getClientRects().length > 0).length; return { pinned: v("[data-pinned-plan]"), inline: v("[data-chat-feed] [data-plan]") }; })()`;
  console.log(
    `CHAT live plan running: ${JSON.stringify(await win.webContents.executeJavaScript(plans))}`,
  );
  mode("light");
  await wait(600);
  await shot("chat-live-card-light");
  mode("dark");
  await wait(600);

  // 主人停掉这一轮：卡片收成一行，下面的「等你答复」换掉，输入框不动
  await probe();
  await call("POST", "/api/v1/sessions/cancelTurn", { id });
  await measure("chat-live-cancel", 1500);
  const left = await win.webContents.executeJavaScript(
    `[...document.querySelectorAll("[data-chat-panel] [data-ask-pending]")].filter((e) => e.getClientRects().length > 0).length`,
  );
  console.log(`CHAT live cancel cards left: ${left}`);
  // 停掉后计划收回对话里原来的位置
  console.log(
    `CHAT live plan stopped: ${JSON.stringify(await win.webContents.executeJavaScript(plans))}`,
  );
  await shot("chat-live-cancel-dark");
}
