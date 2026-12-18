import { type BrowserWindow, screen } from "electron";
import { islandLayout } from "../contract/island.ts";
import type { EventHub } from "../http/events-hub.ts";
import { DragService } from "../modules/drag/service.ts";
import { IslandService } from "../modules/island/service.ts";
import { PinService } from "../modules/pins/service.ts";
import type { SettingsService } from "../modules/settings/service.ts";
import { ClientMotion, clientControls } from "../modules/stage/service.ts";
import type { UiService } from "../modules/ui/service.ts";
import { windowBackground } from "./client-window.ts";
import { createIslandWindow, primaryScreen } from "./island-window.ts";
import { libraryWindow } from "./library-window.ts";
import { createOverlayWindow } from "./overlay-window.ts";
import { pinWindows } from "./pin-window.ts";
import { clientOps, createStageWindow } from "./stage-window.ts";

/**
 * 客户端窗口之外的那几扇窗和管它们的服务：组件库、固定到桌面的小窗口、灵动岛、形变舞台、拖组件的影子层，
 * 以及客户端的开和关（ClientMotion）。从主进程入口拆出来的一段编排，建的顺序和原来一样。
 */
export function createDeskWindows(o: {
  settings: SettingsService;
  events: EventHub;
  ui: UiService;
  /** 这次运行许不许有灵动岛（开发态默认不许） */
  allowIsland: boolean;
  /** 启动时客户端是不是藏着 */
  startHidden: boolean;
  /** 客户端窗口：建得比这里晚，所以每次现取 */
  client(): BrowserWindow | undefined;
  /** 本机接口的地址：也比这里晚有 */
  base(): string | undefined;
  /** 客户端窗口关久了被销毁：重建并等它画好 */
  rebuildClient(): Promise<void>;
  quitting(): boolean;
  /** 客户端开了、关了 */
  onClientVisibility(open: boolean): void;
}) {
  const { settings, events, ui } = o;
  // 进编辑开组件库窗口、退出编辑关掉；直接关掉组件库窗口也算编辑完了（product.md 第 48 条）
  const library = libraryWindow({
    background: () => windowBackground(settings.get()),
    base: o.base,
    beside: () => o.client(),
    onClosed: () => {
      if (!o.quitting()) ui.setEditing(false);
    },
    quitting: o.quitting,
  });
  // 客户端开着时先把组件库窗口建好藏着：第一次进编辑时不用现建（现建那一帧卡到 146ms）。
  // 客户端关久了连它一起销毁（adr-035 §5.4），只开灵动岛时不占这份内存
  let warmTimer: ReturnType<typeof setTimeout> | undefined;
  const onClientVisibility = (open: boolean): void => {
    clearTimeout(warmTimer);
    if (open) warmTimer = setTimeout(() => library.prepare(), 2_000);
    o.onClientVisibility(open);
  };
  // 开机就露出客户端（不经开合动画，不报 onVisibilityChange）：照旧空闲时预热
  if (!o.startHidden) warmTimer = setTimeout(() => library.prepare(), 2_000);
  ui.onEditing = (editing) => {
    island.setEditing(editing);
    if (editing) {
      library.open();
      ensureDragLayer();
    } else {
      library.close();
      retireDragLayer();
    }
  };
  const pinned = pinWindows(() => windowBackground(settings.get()));
  const pins = new PinService(events, pinned);
  const islandSetup = createIslandWindow(
    islandLayout(primaryScreen(), settings.get().island).window,
    o.allowIsland && settings.get().island.enabled,
  );
  let islandWin: BrowserWindow | undefined = islandSetup.win;
  islandWin.on("closed", () => {
    islandWin = undefined;
  });
  const stageSetup = createStageWindow();
  const stageWin = stageSetup.win;
  // 先声明后赋值：岛的 clientControls 要拿它，它又要拿岛
  let motion: ClientMotion | undefined;
  const island = new IslandService(events, {
    screen: primaryScreen,
    settings: () => settings.get().island,
    visible: () => o.allowIsland && settings.get().island.enabled,
    window: islandSetup.control,
    ...clientControls(() => motion),
  });
  // 客户端的开和关：岛长成客户端、客户端缩回岛（舞台上画，contract/stage.ts）
  motion = new ClientMotion(
    events,
    {
      client: clientOps(o.client, o.rebuildClient),
      stage: stageSetup.ops,
      island: () => {
        const win =
          islandWin && !islandWin.isDestroyed()
            ? islandWin.getBounds()
            : { x: 0, y: 0 };
        const { rest } = island.getLayout();
        return { ...rest, x: win.x + rest.x, y: win.y + rest.y };
      },
      islandVisible: () => island.isVisible(),
      onVisibilityChange: onClientVisibility,
      log: (line) => console.log(line),
    },
    o.startHidden ? "closed" : "open",
  );
  // 屏幕变了（接显示器、改分辨率、菜单栏自动隐藏）：岛重新摆
  screen.on("display-metrics-changed", () => island.sync());
  screen.on("display-added", () => island.sync());
  screen.on("display-removed", () => island.sync());
  const syncBackgrounds = () => {
    const color = windowBackground(settings.get());
    for (const win of [o.client(), library.get(), ...pinned.all()]) {
      if (win && !win.isDestroyed()) win.setBackgroundColor(color);
    }
  };
  // 从组件库拖组件：影子画在整屏、永远穿透的影子层上（排在岛上面一级，拖到岛上时影子盖在岛上）。
  // 只有组件库开着（编辑中）才拖得了：进编辑时建好预热，退出编辑一会儿后销毁（adr-035 常驻预算）
  let dragLayer: ReturnType<typeof createOverlayWindow> | undefined;
  let dragRetire: ReturnType<typeof setTimeout> | undefined;
  const dragAlive = () =>
    dragLayer && !dragLayer.win.isDestroyed() ? dragLayer : undefined;
  const ensureDragLayer = () => {
    clearTimeout(dragRetire);
    dragLayer = dragAlive() ?? createOverlayWindow("drag", 4);
    return dragLayer;
  };
  const retireDragLayer = () => {
    clearTimeout(dragRetire);
    // 松手后影子还要 0.2 秒收尾：等一会儿再销毁
    dragRetire = setTimeout(() => {
      dragAlive()?.win.destroy();
      dragLayer = undefined;
    }, 3_000);
  };
  const drag = new DragService(events, {
    layer: {
      show: () => ensureDragLayer().ops.show(),
      hide: () => dragAlive()?.ops.hide(),
    },
    islandPanel: () => {
      if (!island.isVisible() || !islandWin || islandWin.isDestroyed())
        return undefined;
      const win = islandWin.getBounds();
      const { panel } = island.getLayout();
      return { ...panel, x: win.x + panel.x, y: win.y + panel.y };
    },
    clientBounds: () => {
      const client = o.client();
      return client && !client.isDestroyed() && client.isVisible()
        ? client.getBounds()
        : undefined;
    },
  });
  return {
    library,
    /** 客户端关久了：藏着的组件库一起销毁 */
    retireLibrary: () => library.retire(),
    pinned,
    pins,
    island,
    islandWin: () => islandWin,
    motion,
    drag,
    syncBackgrounds,
    /** 退出时：按原来的顺序收掉 */
    destroy(): void {
      for (const win of pinned.all()) win.destroy();
      motion?.stop();
      if (islandWin && !islandWin.isDestroyed()) islandWin.destroy();
      if (!stageWin.isDestroyed()) stageWin.destroy();
      library.get()?.destroy();
      drag.stop();
      clearTimeout(dragRetire);
      dragAlive()?.win.destroy();
    },
  };
}
