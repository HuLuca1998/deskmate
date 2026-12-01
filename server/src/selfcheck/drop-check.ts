import fs from "node:fs";
import path from "node:path";
import { BrowserWindow } from "electron";
import type { IslandLayout } from "../contract/island.ts";
import type { PlacementService } from "../modules/placements/service.ts";

/**
 * 自查（--shots=<目录> --only=drop）：从组件库窗口按住拖到首页、灵动岛，用真的鼠标事件。
 * 鼠标按在组件库窗口上（它捉住鼠标），一路挪到别的窗口上方再松开——和人手拖的事件顺序一样。
 * 编辑状态要已经打开（组件库窗口开着、岛展开）。每一步打一行 DROP，最后核对存下来的摆法。
 */
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Pt = { x: number; y: number };

const viewOf = (view: string) =>
  BrowserWindow.getAllWindows().find(
    (w) => !w.isDestroyed() && w.webContents.getURL().includes(`view=${view}`),
  );

async function cardCenter(
  lib: BrowserWindow,
  widget: string,
  size: string,
): Promise<Pt | null> {
  return lib.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('[data-widget="${widget}"][data-size="${size}"]');
    if (!el) return null;
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
}

/** 首页某一格的正中，屏幕坐标 */
async function homeCell(
  client: BrowserWindow,
  x: number,
  y: number,
  w: number,
  h: number,
): Promise<Pt> {
  const p: Pt = await client.webContents.executeJavaScript(`(() => {
    const page = document.querySelector('[data-key]')?.closest('.will-change-transform');
    const r = page.getBoundingClientRect();
    const s = Number(page.dataset.scale || 1);
    return { x: r.left + (${x} * 52 + ${(w * 52 - 8) / 2}) * s, y: r.top + (${y} * 52 + ${(h * 52 - 8) / 2}) * s };
  })()`);
  const b = client.getContentBounds();
  return { x: Math.round(b.x + p.x), y: Math.round(b.y + p.y) };
}

/** 在组件库窗口里按下，一路挪到屏幕上的 to，松开；挪到七成时可以存图 */
async function dragOut(
  lib: BrowserWindow,
  from: Pt,
  to: Pt,
  mid?: () => Promise<void>,
) {
  const b = lib.getContentBounds();
  const send = (type: "mouseDown" | "mouseMove" | "mouseUp", s: Pt) =>
    lib.webContents.sendInputEvent({
      type,
      x: s.x - b.x,
      y: s.y - b.y,
      globalX: s.x,
      globalY: s.y,
      button: "left",
      clickCount: 1,
    });
  const start = { x: b.x + from.x, y: b.y + from.y };
  send("mouseMove", start);
  send("mouseDown", start);
  const steps = 30;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    send("mouseMove", {
      x: Math.round(start.x + (to.x - start.x) * t),
      y: Math.round(start.y + (to.y - start.y) * t),
    });
    await wait(16);
    if (i === Math.round(steps * 0.8) && mid) await mid();
  }
  await wait(160);
  send("mouseUp", to);
  await wait(700);
}

export async function runDropCheck(
  client: BrowserWindow,
  services: {
    placements: PlacementService;
    islandWin: BrowserWindow | undefined;
    islandLayout(): IslandLayout;
  },
  dir: string,
): Promise<void> {
  const lib = viewOf("library");
  console.log(`DROP library window open: ${!!lib}`);
  if (!lib) return;
  const shot = async (win: BrowserWindow, name: string) => {
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(dir, `${name}.png`), image.toPNG());
    console.log(`SHOT ${path.join(dir, `${name}.png`)}`);
  };
  const keys = (place: "home" | "island") =>
    (services.placements.get(place) ?? []).map((i) => `${i.key}@${i.x},${i.y}`);

  // 1. 拖到首页的空格子
  const wifi = await cardCenter(lib, "system.wifi", "1x1");
  if (wifi)
    await dragOut(lib, wifi, await homeCell(client, 19, 9, 1, 1), () =>
      shot(client, "drop-home-dragging"),
    );
  console.log(
    `DROP to home: ${keys("home")
      .filter((k) => k.startsWith("wifi"))
      .join(" ")} (expect a wifi-n@19,9)`,
  );

  // 2. 拖到岛上的空格子（默认摆法里 8×3 只空着 (7,1)）
  const islandWin = services.islandWin;
  if (islandWin) {
    const b = islandWin.getBounds();
    const { panel, rest } = services.islandLayout();
    const at = {
      x: b.x + panel.x + 12 + 7 * 52 + 22,
      y: b.y + rest.height + 8 + 1 * 52 + 22,
    };
    const focus = await cardCenter(lib, "system.focus", "1x1");
    if (focus)
      await dragOut(lib, focus, at, () =>
        shot(islandWin, "drop-island-dragging"),
      );
    console.log(
      `DROP to island: ${keys("island")
        .filter((k) => k.startsWith("focus"))
        .join(" ")} (expect a focus-n@7,1)`,
    );

    // 3. 岛放不下的（问候 16×2）：拖到岛上应当被拒
    const before = keys("island").length;
    const greet = await cardCenter(lib, "demo.greeting", "16x2");
    if (greet) await dragOut(lib, greet, { x: at.x - 200, y: at.y });
    console.log(
      `DROP refused on island: island items ${before} -> ${keys("island").length} (expect unchanged)`,
    );
    await shot(islandWin, "drop-island-after");
  }
  await shot(client, "drop-home-after");
}
