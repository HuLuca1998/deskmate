import type { BrowserWindow } from "electron";

/**
 * 自查 --only=chat 的版面：把对话里能展开的都展开（思考、命令组、每条命令、改文件），
 * 演示的一整轮、提问卡、权限卡、答过的权限卡各来一遍，
 * 在当前尺寸和最小窗口各查一遍「伸出对话区又没被裁住」的元素，各截一张。
 * 横向能滚的（代码块、表格）和裁住的不算：只抓真正画到对话区外面去的。
 */

type Shot = (name: string, from?: BrowserWindow) => Promise<void>;

/** 展开对话区里所有收着的，返回展开了几个 */
const EXPAND_ALL = `(async () => {
  const feed = [...document.querySelectorAll("[data-chat-feed]")].find((e) => e.getClientRects().length > 0);
  if (!feed) return -1;
  let opened = 0;
  // 展开后会冒出新的可展开项（命令组里的每条命令），多来几遍
  for (let round = 0; round < 4; round++) {
    const closed = [...feed.querySelectorAll('[aria-expanded="false"]')];
    if (closed.length === 0) break;
    for (const b of closed) { b.click(); opened++; }
    await new Promise((r) => setTimeout(r, 450));
  }
  return opened;
})()`;

/** 伸出对话区左右边、一路往上又没有哪层把它裁住的元素 */
const OVERFLOW = `(() => {
  const feed = [...document.querySelectorAll("[data-chat-feed]")].find((e) => e.getClientRects().length > 0);
  if (!feed) return { found: false };
  const box = feed.getBoundingClientRect();
  const clipped = (el) => {
    for (let p = el.parentElement; p && p !== feed; p = p.parentElement) {
      if (getComputedStyle(p).overflowX !== "visible") return true;
    }
    return false;
  };
  const all = [...feed.querySelectorAll("*")];
  const out = all.filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && (r.right > box.right + 1 || r.left < box.left - 1) && !clipped(e);
  });
  const name = (e) => e.tagName.toLowerCase() + (typeof e.className === "string" && e.className ? "." + e.className.split(" ").slice(0, 3).join(".") : "");
  return { found: true, checked: all.length, width: Math.round(box.width), overflow: out.length, samples: out.slice(0, 5).map(name) };
})()`;

export async function runChatLayoutCheck(
  win: BrowserWindow,
  /** 哪个对话、什么状态：写进日志和截图名 */
  name: string,
  shot: Shot,
  wait: (ms: number) => Promise<unknown>,
): Promise<void> {
  const opened = await win.webContents.executeJavaScript(EXPAND_ALL);
  await wait(500);
  const wide = await win.webContents.executeJavaScript(OVERFLOW);
  console.log(
    `CHAT layout ${JSON.stringify({ name, size: "normal", opened, ...wide })}`,
  );
  const [w, h] = win.getSize();
  const [minW, minH] = win.getMinimumSize();
  win.setSize(minW || 760, minH || 520);
  await wait(900);
  const narrow = await win.webContents.executeJavaScript(OVERFLOW);
  console.log(
    `CHAT layout ${JSON.stringify({ name, size: "min", opened, ...narrow })}`,
  );
  await shot(`chat-min-${name}`);
  // 有命令组的翻到展开的命令详情（输出、改动）再截一张
  const group = await win.webContents.executeJavaScript(
    `(() => { const g = [...document.querySelectorAll("[data-chat-feed] [data-tool-group]")].find((e) => e.getClientRects().length > 0); g?.scrollIntoView({ block: "start" }); return Boolean(g); })()`,
  );
  if (group) {
    await wait(400);
    await shot(`chat-min-${name}-tools`);
  }
  win.setSize(w ?? 1240, h ?? 800);
  await wait(600);
}
