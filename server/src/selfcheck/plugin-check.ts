import fs from "node:fs";
import path from "node:path";
import { BrowserWindow } from "electron";
import type { PlacementService } from "../modules/placements/service.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import type { SettingsService } from "../modules/settings/service.ts";
import type { UiService } from "../modules/ui/service.ts";

/**
 * 自查（--shots=<目录> --only=plugins）：装一个真的插件（默认是用户的歌词插件，DESKMATE_TEST_PLUGIN 可换），
 * 看组件库里插件那一组的名字、把插件的组件摆到首页、停用插件后那一格是不是「已停用」的淡格子、
 * 再打开是不是原样回来；影子层（另一个窗口）认不认得插件的组件。都在自查用的临时用户数据目录里，不碰主人的插件。
 */
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SOURCE =
  process.env.DESKMATE_TEST_PLUGIN ??
  "https://github.com/HuLuca1998/deskmate-plugin-lyrics";

const viewOf = (view: string) =>
  BrowserWindow.getAllWindows().find(
    (w) => !w.isDestroyed() && w.webContents.getURL().includes(`view=${view}`),
  );

export async function runPluginCheck(
  client: BrowserWindow,
  services: {
    plugins: PluginService;
    placements: PlacementService;
    ui: UiService;
    settings?: SettingsService;
  },
  dir: string,
): Promise<void> {
  const shot = async (win: BrowserWindow, name: string) => {
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(dir, `${name}.png`), image.toPNG());
    console.log(`SHOT ${path.join(dir, `${name}.png`)}`);
  };
  // 交回来的是插件仓库里原样的清单：组件在 contributes.widgets，尺寸写成 [宽, 高]
  const staged = (await services.plugins.inspect(SOURCE, undefined)) as {
    token: string;
    manifest: {
      id: string;
      name: string;
      contributes?: {
        widgets?: { id: string; sizes: [number, number][]; page?: string }[];
      };
    };
  };
  services.plugins.install(staged.token);
  const id = staged.manifest.id;
  const widgets = staged.manifest.contributes?.widgets ?? [];
  const widget = widgets.find((w) => !w.page) ?? widgets[0];
  console.log(
    `PLUGIN installed ${id} (${staged.manifest.name}); widget ${widget?.id ?? "none"}`,
  );
  if (!widget) return;
  const [w, h] = widget.sizes[0] ?? [4, 1];
  const size = { w, h };
  const key = `${widget.id}-check`;

  // 摆到首页右下角的空处
  const home = services.placements.get("home") ?? [];
  services.placements.save("home", [
    ...home,
    {
      key,
      widget: `${id}.${widget.id}`,
      x: 21 - size.w,
      y: 13 - size.h,
      ...size,
    },
  ]);
  services.ui.setEditing(true);
  await wait(2500);
  const lib = viewOf("library");
  if (lib) {
    const groups: string[] = await lib.webContents.executeJavaScript(
      `[...document.querySelectorAll('nav button')].map((b) => b.textContent.trim())`,
    );
    console.log(
      `PLUGIN library groups: ${groups.join(" | ")} (expect the plugin's name, not shell:library.group.${id})`,
    );
    await shot(lib, "plugin-library");
  }
  // 影子层（另一个窗口）认不认得插件的组件：真的从组件库按住拖出去，拖到一半数影子层上不透明的像素
  const drag = viewOf("drag");
  if (lib && drag) {
    const card: { x: number; y: number } | null =
      await lib.webContents.executeJavaScript(`(() => {
      const el = document.querySelector('[data-widget="${id}.${widget.id}"]');
      if (!el) return null;
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
    if (card) {
      const b = lib.getContentBounds();
      const send = (
        type: "mouseDown" | "mouseMove" | "mouseUp",
        x: number,
        y: number,
      ) =>
        lib.webContents.sendInputEvent({
          type,
          x: x - b.x,
          y: y - b.y,
          globalX: x,
          globalY: y,
          button: "left",
          clickCount: 1,
        });
      const start = { x: b.x + card.x, y: b.y + card.y };
      send("mouseMove", start.x, start.y);
      send("mouseDown", start.x, start.y);
      for (let i = 1; i <= 12; i++) {
        send("mouseMove", start.x - i * 25, start.y + i * 6);
        await wait(16);
      }
      await wait(300);
      const bitmap = (await drag.webContents.capturePage()).toBitmap();
      let painted = 0;
      for (let i = 3; i < bitmap.length; i += 4)
        if ((bitmap[i] ?? 0) > 0) painted++;
      send("mouseMove", start.x, start.y);
      await wait(30);
      lib.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
      send("mouseUp", start.x, start.y);
      await wait(400);
      console.log(
        `PLUGIN drag layer painted pixels: ${painted} (expect > 1000: the plugin widget's ghost is drawn)`,
      );
    } else {
      console.log("PLUGIN no library card for the plugin widget");
    }
  }
  services.ui.setEditing(false);
  await wait(800);
  await shot(client, "plugin-home-enabled");

  services.plugins.setEnabled(id, false);
  await wait(1500);
  const disabled = await client.webContents.executeJavaScript(
    `(() => { const el = document.querySelector('[data-key="${key}"]'); return el ? (el.hasAttribute('data-missing') ? 'missing-tile' : 'live-tile') : 'gone'; })()`,
  );
  console.log(
    `PLUGIN after disable: ${disabled} (expect missing-tile); saved still has it: ${!!services.placements.get("home")?.some((i) => i.key === key)}`,
  );
  await shot(client, "plugin-home-disabled");

  services.plugins.setEnabled(id, true);
  await wait(1500);
  const back = await client.webContents.executeJavaScript(
    `(() => { const el = document.querySelector('[data-key="${key}"]'); return el ? (el.hasAttribute('data-missing') ? 'missing-tile' : 'live-tile') : 'gone'; })()`,
  );
  console.log(`PLUGIN after enable: ${back} (expect live-tile)`);

  // 插件页面收没收到主题（plugin-frame.tsx 收到 deskmate:ready 再发）：点菜单里的插件项打开它的页面，
  // 到插件页面里读 sdk 写上的深浅和颜色变量
  const item: { x: number; y: number } | null =
    await client.webContents.executeJavaScript(`(() => {
    const el = [...document.querySelectorAll('[data-menu-pane] button, [data-menu-pane] a')].find((b) => b.textContent.trim() === ${JSON.stringify(staged.manifest.name)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
  if (!item) {
    console.log("PLUGIN no menu item for the plugin page");
    return;
  }
  client.webContents.sendInputEvent({
    type: "mouseDown",
    x: item.x,
    y: item.y,
    button: "left",
    clickCount: 1,
  });
  client.webContents.sendInputEvent({
    type: "mouseUp",
    x: item.x,
    y: item.y,
    button: "left",
    clickCount: 1,
  });
  await wait(3000);
  const frame = client.webContents.mainFrame.framesInSubtree.find((f) =>
    f.url.startsWith(`deskmate-plugin://${id}`),
  );
  const got = frame
    ? await frame.executeJavaScript(
        "document.documentElement.dataset.scheme + ' ' + getComputedStyle(document.documentElement).getPropertyValue('--background').trim()",
      )
    : "no frame";
  console.log(`PLUGIN page theme: ${got} (expect "dark #…")`);
  await shot(client, "plugin-page");

  // 插件页面开着时菜单换档（审查：iframe 每帧跟着改宽会掉 4～7 帧；现在换档时钉住宽度），三档轮两圈，看 FRAMES
  if (services.settings) {
    for (let round = 0; round < 2; round++) {
      for (const mode of ["icons", "hidden", "full"] as const) {
        services.settings.patch({ menu: { mode } });
        await wait(700);
      }
    }
    // 设置里的「插件」总览和单个插件子菜单，一深一浅各截一张（06-ui §7、product.md 第 69 条）
    for (const mode of ["dark", "light"] as const) {
      services.settings.patch({ appearance: { palette: "graphite", mode } });
      services.ui.openSettings("plugins");
      await wait(900);
      await shot(client, `settings-plugins-${mode}`);
      services.ui.openSettings(`plugin:${id}`);
      await wait(700);
      await shot(client, `settings-plugin-sub-${mode}`);
      services.ui.closeSettings();
      await wait(400);
    }
    services.settings.patch({
      appearance: { palette: "graphite", mode: "dark" },
    });
  }
}
