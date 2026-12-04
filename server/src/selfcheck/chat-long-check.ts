import type { BrowserWindow } from "electron";
import type { SettingsService } from "../modules/settings/service.ts";
import { START_PROBE, STOP_PROBE } from "./chat-real.ts";

/**
 * 自查 --only=chat 的长对话：假 agent 的「long N」连答几百轮（每轮一条命令加一段正文），
 * 开成面板后从底往上一帧一帧翻到顶（翻到顶会再多画一段），记帧间隔、长任务、布局位移，
 * 还有「跳」：同一条在相邻两帧里挪的距离和滚动的距离对不上。最后把窗口缩到最小尺寸截两张（菜单完整档、仅图标档）。
 */

type Shot = (name: string, from?: BrowserWindow) => Promise<void>;
type Call = (method: string, route: string, body?: unknown) => Promise<unknown>;

const TURNS = 240;
const STEP = 120;

/** 在页面里连发 TURNS 轮，每轮等对话回到 ready 再发下一句 */
const FILL = (id: string) => `(async () => {
  const e = await window.deskmate.getEndpoint();
  const post = (route, body) => fetch(e.base + route, { method: "POST", headers: { Authorization: "Bearer " + e.token, "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
  const status = async () => (await fetch(e.base + "/api/v1/sessions/listSessions", { headers: { Authorization: "Bearer " + e.token } }).then((r) => r.json())).data.find((s) => s.id === ${JSON.stringify(id)})?.status;
  const t0 = performance.now();
  for (let i = 0; i < ${TURNS}; i++) {
    const r = await post("/api/v1/sessions/sendPrompt", { id: ${JSON.stringify(id)}, text: "long " + i });
    if (r.code !== 0) return { sent: i, error: r.code };
    while ((await status()) !== "ready") await new Promise((res) => setTimeout(res, 10));
  }
  return { sent: ${TURNS}, seconds: +((performance.now() - t0) / 1000).toFixed(1) };
})()`;

/** 从底往上翻到顶：每帧上移 STEP，看视口里同一条挪了多少 */
const SCROLL_UP = `(async () => {
  const feed = [...document.querySelectorAll("[data-chat-panel] .overflow-y-auto")].find((e) => e.getClientRects().length > 0);
  if (!feed) return { found: false };
  const content = feed.firstElementChild;
  const box = feed.getBoundingClientRect();
  const probe = () => {
    const el = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    const row = el && [...content.children].find((c) => c.contains(el));
    return row ? { row, top: row.getBoundingClientRect().top } : undefined;
  };
  let jumps = 0, steps = 0, maxOff = 0, loads = 0, rows = content.children.length;
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  await frame();
  while (feed.scrollTop > 0 && steps < 3000) {
    const before = probe();
    const want = Math.min(${STEP}, feed.scrollTop);
    feed.scrollTop -= want;
    await frame();
    steps++;
    if (content.children.length !== rows) { loads++; rows = content.children.length; }
    if (!before || !before.row.isConnected) continue;
    const off = Math.abs(before.row.getBoundingClientRect().top - before.top - want);
    maxOff = Math.max(maxOff, off);
    if (off > 2) jumps++;
  }
  return { found: true, steps, loads, rows, jumps, maxJumpPx: +maxOff.toFixed(1), atTop: feed.scrollTop === 0 };
})()`;

export async function runChatLongCheck(
  win: BrowserWindow,
  settings: SettingsService,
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
  await wait(500);
  const filled = await win.webContents.executeJavaScript(FILL(s.id));
  console.log(`CHAT long fill ${JSON.stringify(filled)}`);
  settings.patch({ appearance: { palette: "graphite", mode: "dark" } });
  console.log(`CHAT opened long: ${await open(s.id)}`);
  await wait(1500);
  await win.webContents.executeJavaScript(START_PROBE);
  const scrolled = await win.webContents.executeJavaScript(SCROLL_UP);
  const frames = await win.webContents.executeJavaScript(STOP_PROBE);
  console.log(
    `FRAMES ${JSON.stringify({ label: "chat-long-scroll", turns: TURNS, ...scrolled, ...frames })}`,
  );
  await wait(400);
  await shot("chat-long-top-dark");

  // 最小窗口：对话、侧栏、输入框挤在一起时不能叠、不能截断按钮
  const [w, h] = win.getSize();
  const [minW, minH] = win.getMinimumSize();
  win.setSize(minW || 760, minH || 520);
  await wait(900);
  await shot("chat-min-full-dark");
  // 鼠标真移到项目行上：两个按钮露出来，名字在按钮底下淡掉，不重排
  const row = (await win.webContents.executeJavaScript(
    `(() => { const r = document.querySelector(".group\\\\/project")?.getBoundingClientRect(); return r ? { x: Math.round(r.left + 30), y: Math.round(r.top + r.height / 2) } : null; })()`,
  )) as { x: number; y: number } | null;
  if (row) {
    win.webContents.sendInputEvent({ type: "mouseMove", ...row });
    await wait(500);
    await shot("chat-min-hover-dark");
    win.webContents.sendInputEvent({ type: "mouseMove", x: 400, y: 300 });
  }
  // 换主题和收菜单分开做：菜单的帧（menu-full-icons）只量菜单自己，不混进整页换色
  settings.patch({ appearance: { palette: "graphite", mode: "light" } });
  await wait(900);
  settings.patch({ menu: { mode: "icons" } });
  await wait(1200);
  await shot("chat-min-icons-light");
  settings.patch({ menu: { mode: "full" } });
  await wait(900);
  win.setSize(w ?? 1240, h ?? 800);
  await wait(600);
}
