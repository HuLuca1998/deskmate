import type { BrowserWindow, WebFrameMain } from "electron";

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function clickAt(
  win: BrowserWindow,
  pt: { x: number; y: number },
  parkMouse = true,
): Promise<void> {
  win.webContents.sendInputEvent({ type: "mouseMove", x: pt.x, y: pt.y });
  await wait(30);
  win.webContents.sendInputEvent({
    type: "mouseDown",
    x: pt.x,
    y: pt.y,
    button: "left",
    clickCount: 1,
  });
  await wait(30);
  win.webContents.sendInputEvent({
    type: "mouseUp",
    x: pt.x,
    y: pt.y,
    button: "left",
    clickCount: 1,
  });
  if (parkMouse) {
    await wait(20);
    win.webContents.sendInputEvent({ type: "mouseMove", x: 10, y: 10 });
  }
}

export async function clickAtCdp(
  win: BrowserWindow,
  pt: { x: number; y: number },
): Promise<void> {
  if (!win.webContents.debugger.isAttached()) {
    win.webContents.debugger.attach("1.3");
  }
  await win.webContents.debugger.sendCommand("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: pt.x,
    y: pt.y,
  });
  await win.webContents.debugger.sendCommand("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: pt.x,
    y: pt.y,
    button: "left",
    clickCount: 1,
  });
  await win.webContents.debugger.sendCommand("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: pt.x,
    y: pt.y,
    button: "left",
    clickCount: 1,
  });
  await win.webContents.debugger.sendCommand("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: 10,
    y: 10,
  });
}

export async function centerOf(
  win: BrowserWindow,
  selector: string,
): Promise<{ x: number; y: number } | null> {
  return win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
  })()`);
}

export async function callApi(
  win: BrowserWindow,
  method: string,
  route: string,
  body?: unknown,
): Promise<unknown> {
  const r = await win.webContents.executeJavaScript(`(async () => {
    const e = await window.deskmate.getEndpoint();
    const res = await fetch(e.base + ${JSON.stringify(route)}, {
      method: ${JSON.stringify(method)},
      headers: { Authorization: "Bearer " + e.token, "Content-Type": "application/json" },
      ${body === undefined ? "" : `body: ${JSON.stringify(JSON.stringify(body))},`}
    });
    return res.json();
  })()`);
  if (r?.code !== 0) {
    throw new Error(`API ${route} failed: ${JSON.stringify(r)}`);
  }
  return r.data;
}

export async function waitUntil(
  check: () => Promise<boolean>,
  timeoutMs: number,
  label: string,
  pollMs = 100,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await wait(pollMs);
  }
  throw new Error(`workspace-plugin check timed out waiting for: ${label}`);
}

export function findPluginFrame(
  win: BrowserWindow,
  pageName: string,
): WebFrameMain | undefined {
  return win.webContents.mainFrame.framesInSubtree.find(
    (f) =>
      f.url.startsWith("deskmate-plugin://workspace/") &&
      f.url.includes(pageName),
  );
}

export async function clickInFrame(
  win: BrowserWindow,
  frame: WebFrameMain,
  pageName: string,
  evalPointScript: string,
  label: string,
): Promise<void> {
  const rel = (await frame.executeJavaScript(evalPointScript)) as {
    x: number;
    y: number;
  } | null;
  if (!rel) throw new Error(`target inside ${pageName} not found: ${label}`);
  const origin = (await win.webContents.executeJavaScript(`(() => {
    const iframes = [...document.querySelectorAll('iframe')];
    const target = iframes.find((el) => (el.getAttribute('src') || '').includes(${JSON.stringify(pageName)}));
    if (!target) return null;
    const r = target.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? { x: Math.round(r.left), y: Math.round(r.top) } : null;
  })()`)) as { x: number; y: number } | null;
  if (!origin) throw new Error(`iframe ${pageName} rect not visible`);
  await clickAtCdp(win, { x: origin.x + rel.x, y: origin.y + rel.y });
}

export async function clickTreeRow(
  win: BrowserWindow,
  frame: WebFrameMain,
  titlePath: string,
): Promise<void> {
  await clickInFrame(
    win,
    frame,
    "files.html",
    `(() => {
      const btn = [...document.querySelectorAll('.tree-row')]
        .find((el) => el.getAttribute('title') === ${JSON.stringify(titlePath)});
      if (!btn) return null;
      btn.scrollIntoView({ block: 'center' });
      const r = btn.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
    })()`,
    `tree row ${titlePath}`,
  );
}

export async function openSidebarPluginMenu(
  win: BrowserWindow,
  title: string,
): Promise<void> {
  let item = (await win.webContents.executeJavaScript(`(() => {
    const el = [...document.querySelectorAll('[data-menu-pane] button, [data-menu-pane] a')]
      .find((b) => b.textContent?.trim() === ${JSON.stringify(title)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
  })()`)) as { x: number; y: number } | null;

  if (!item) {
    const trigger = await centerOf(
      win,
      '[data-menu-pane] button[aria-haspopup="menu"]',
    );
    if (!trigger) throw new Error("sidebar plugin menu trigger not found");
    await clickAt(win, trigger, false);
    await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `Boolean(document.querySelector('[role="menu"]'))`,
        ),
      4000,
      "plugin menu popover",
    );
    await wait(250);
    item = (await win.webContents.executeJavaScript(`(() => {
      const el = [...document.querySelectorAll('[role="menu"] button[role="menuitem"]')]
        .find((b) => b.textContent?.trim() === ${JSON.stringify(title)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
    })()`)) as { x: number; y: number } | null;
  }
  if (!item) throw new Error(`plugin menu item not found: ${title}`);
  await clickAt(win, item);
}

export async function openSidebarHome(win: BrowserWindow): Promise<void> {
  const item = (await win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('[data-menu-pane] nav button:not([aria-haspopup])');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
  })()`)) as { x: number; y: number } | null;
  if (!item) throw new Error("sidebar home button not found");
  await clickAt(win, item);
}

export async function measureFrameScroll(
  frame: WebFrameMain,
  selector: string,
): Promise<{
  frames: number;
  medianMs: number;
  maxMs: number;
  slowFrames: number;
}> {
  return (await frame.executeJavaScript(`(async () => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return { frames: 0, medianMs: 0, maxMs: 0, slowFrames: 0 };
    const deltas = [];
    let last;
    for (let i = 0; i < 40; i++) {
      const t = await new Promise((r) => requestAnimationFrame(r));
      if (last !== undefined) deltas.push(t - last);
      last = t;
      el.scrollTop = i < 20 ? i * 30 : (40 - i) * 30;
    }
    const sorted = [...deltas].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    return {
      frames: deltas.length,
      medianMs: +median.toFixed(1),
      maxMs: +(sorted.at(-1) ?? 0).toFixed(1),
      slowFrames: deltas.filter((d) => d > median * 1.5).length,
    };
  })()`)) as {
    frames: number;
    medianMs: number;
    maxMs: number;
    slowFrames: number;
  };
}
