import fs from "node:fs";
import path from "node:path";
import type { BrowserWindow } from "electron";
import type { Placement } from "../contract/placements.ts";
import type { PlacementService } from "../modules/placements/service.ts";
import type { UiService } from "../modules/ui/service.ts";

/**
 * 自查（--shots=<目录> --only=edit）：首页编辑，用真的鼠标事件（sendInputEvent）走一遍：
 * 进编辑存图 → 把 wifi 拖到空格子（拖到一半存图）→ 拖到别人身上（应当弹回）→ 点减号拿掉 focus → 退出编辑。
 * 每一步打一行 EDIT，最后核对存下来的摆法。
 */
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 某一格（或某个组件）在窗口里的位置：按首页现在的倍数算 */
async function cellCenter(
  win: BrowserWindow,
  x: number,
  y: number,
): Promise<{ x: number; y: number }> {
  return win.webContents.executeJavaScript(`(() => {
    const tile = document.querySelector('[data-key]');
    const page = tile?.closest('.will-change-transform');
    const r = page.getBoundingClientRect();
    const s = Number(page.dataset.scale || 1);
    return { x: Math.round(r.left + (${x} * 52 + 22) * s), y: Math.round(r.top + (${y} * 52 + 22) * s) };
  })()`);
}

async function center(
  win: BrowserWindow,
  selector: string,
): Promise<{ x: number; y: number } | null> {
  return win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
}

/** 按下、分几步挪过去（中途可以存图）、松开 */
async function drag(
  win: BrowserWindow,
  from: { x: number; y: number },
  to: { x: number; y: number },
  midShot?: () => Promise<void>,
) {
  const send = (
    type: "mouseDown" | "mouseMove" | "mouseUp",
    p: { x: number; y: number },
  ) =>
    win.webContents.sendInputEvent({
      type,
      x: p.x,
      y: p.y,
      button: "left",
      clickCount: 1,
    });
  send("mouseMove", from);
  send("mouseDown", from);
  const steps = 18;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    send("mouseMove", {
      x: Math.round(from.x + (to.x - from.x) * t),
      y: Math.round(from.y + (to.y - from.y) * t),
    });
    await wait(16);
    if (i === Math.round(steps * 0.7) && midShot) await midShot();
  }
  await wait(120);
  send("mouseUp", to);
  await wait(500);
}

const where = (items: Placement[] | null, key: string) => {
  const it = items?.find((i) => i.key === key);
  return it ? `${it.x},${it.y}` : "gone";
};

export async function runEditCheck(
  win: BrowserWindow,
  services: { ui: UiService; placements: PlacementService },
  dir: string,
): Promise<void> {
  const shot = async (name: string) => {
    const image = await win.webContents.capturePage();
    const file = path.join(dir, `${name}.png`);
    fs.writeFileSync(file, image.toPNG());
    console.log(`SHOT ${file}`);
  };
  win.focus();
  services.ui.setEditing(true);
  await wait(900);
  await shot("edit-home");

  // 组件库窗口：进编辑时开了；存一张，再真点一下「电池 2×1」，首页应当多一个
  const { BrowserWindow: BW } = await import("electron");
  const lib = BW.getAllWindows().find((w) =>
    w.webContents.getURL().includes("view=library"),
  );
  console.log(`EDIT library window open: ${!!lib}`);
  if (lib) {
    lib.webContents.on("console-message", (e) => {
      if (e.level === "warning" || e.level === "error")
        console.log(`PAGE library ${e.level} ${e.message.slice(0, 300)}`);
    });
    await wait(600);
    const image = await lib.webContents.capturePage();
    fs.writeFileSync(path.join(dir, "library.png"), image.toPNG());
    const card = await center(
      lib,
      '[data-widget="system.battery"][data-size="2x1"]',
    );
    const before = services.placements.get("home")?.length ?? 0;
    if (card) {
      lib.webContents.sendInputEvent({
        type: "mouseDown",
        x: card.x,
        y: card.y,
        button: "left",
        clickCount: 1,
      });
      lib.webContents.sendInputEvent({
        type: "mouseUp",
        x: card.x,
        y: card.y,
        button: "left",
        clickCount: 1,
      });
    }
    await wait(700);
    const added = services.placements
      .get("home")
      ?.find((i) => i.key === "battery-1");
    console.log(
      `EDIT library click: home items ${before} -> ${services.placements.get("home")?.length}, battery-1 at ${added ? `${added.x},${added.y}` : "missing"}`,
    );
    await shot("edit-library-added");
  }

  const wifi = await center(win, '[data-key="wifi"]');
  const target = await cellCenter(win, 18, 6);
  if (wifi) await drag(win, wifi, target, () => shot("edit-dragging"));
  console.log(
    `EDIT drop on empty cell: wifi at ${where(services.placements.get("home"), "wifi")} (expect 18,6)`,
  );

  const wifi2 = await center(win, '[data-key="wifi"]');
  const media = await center(win, '[data-key="media"]');
  const before = where(services.placements.get("home"), "wifi");
  if (wifi2 && media) await drag(win, wifi2, media);
  console.log(
    `EDIT drop on occupied cell: wifi at ${where(services.placements.get("home"), "wifi")} (expect still ${before})`,
  );

  const minus = await center(win, '[data-key="focus"] > button');
  if (minus) {
    win.webContents.sendInputEvent({
      type: "mouseDown",
      x: minus.x,
      y: minus.y,
      button: "left",
      clickCount: 1,
    });
    win.webContents.sendInputEvent({
      type: "mouseUp",
      x: minus.x,
      y: minus.y,
      button: "left",
      clickCount: 1,
    });
  }
  await wait(600);
  console.log(
    `EDIT minus clicked: focus ${where(services.placements.get("home"), "focus")} (expect gone)`,
  );
  await shot("edit-after");
  services.ui.setEditing(false);
  await wait(600);
  await shot("edit-done");
  // 组件库窗口退出编辑时是藏起来（下次进编辑不用现建），看它还露不露着
  const libAfter = BW.getAllWindows().some(
    (w) =>
      !w.isDestroyed() &&
      w.isVisible() &&
      w.webContents.getURL().includes("view=library"),
  );
  console.log(
    `EDIT exit editing: editing=${services.ui.getEditing().editing}, library window open=${libAfter}`,
  );
}
