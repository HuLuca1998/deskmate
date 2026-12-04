import type { BrowserWindow } from "electron";

/**
 * 自查：鼠标真点一下菜单里的「首页」，再按一下 Esc，看焦点和焦点环落在哪。
 * 应当是 body、没有焦点环（client/src/lib/blur-buttons.ts）；
 * 按钮留着焦点的话，按了键 Chromium 就给它画一圈蓝框（用户 2026-12-04 截图）。
 */
export async function runFocusCheck(
  win: BrowserWindow,
  wait: (ms: number) => Promise<unknown>,
): Promise<void> {
  const wc = win.webContents;
  const at = (await wc.executeJavaScript(
    `(() => { const r = document.querySelector("nav button")?.getBoundingClientRect(); return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null; })()`,
  )) as { x: number; y: number } | null;
  if (!at) {
    console.log('CHAT focus-ring {"found":false}');
    return;
  }
  wc.sendInputEvent({
    type: "mouseDown",
    ...at,
    button: "left",
    clickCount: 1,
  });
  wc.sendInputEvent({ type: "mouseUp", ...at, button: "left", clickCount: 1 });
  await wait(200);
  wc.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  wc.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  await wait(300);
  const after = await wc.executeJavaScript(
    `({ active: document.activeElement?.tagName, ring: document.querySelector(":focus-visible")?.textContent?.trim() ?? null })`,
  );
  console.log(`CHAT focus-ring ${JSON.stringify({ found: true, ...after })}`);
}
