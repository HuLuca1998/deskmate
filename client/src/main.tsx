import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { readPanelId } from "../../server/src/contract/pins.ts";
import { PLUGIN_ID } from "../../server/src/contract/plugins/manifest.ts";
import type { Settings } from "../../server/src/contract/settings.ts";
import { getLayout } from "./api/dock.ts";
import { getSettings } from "./api/settings.ts";
import { ErrorBoundary } from "./components/errors/error-boundary.tsx";
import { describeError } from "./components/errors/failure.ts";
import { RootFallback } from "./components/errors/fallbacks.tsx";
import { TipGroup } from "./components/tooltip.tsx";
import { Toaster } from "./components/ui/sonner.tsx";
import { i18n } from "./i18n/index.ts";
import { pressOnFrameFocus } from "./lib/iframe-press.ts";
import { shell } from "./lib/platform.ts";
import { retrying } from "./lib/retrying.ts";
import "@fontsource-variable/inter";
import "./index.css";
import "./motion.css";

/** 缓存：不自己重试、不在窗口回到前台时重取——变化靠推送（docs/rules/15-api.md §6） */
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});

/**
 * 同一份页面装在七种窗口里，按地址分：?view=island 是灵动岛（server/src/windows/island-window.ts），
 * ?view=stage 是开关客户端时的形变舞台（stage-window.ts），?view=library 是组件库窗口（library-window.ts），?view=drag 是拖组件时的影子层，
 * ?pin=<面板> 是固定在桌面上的小窗口（pin-window.ts），?view=desktop 是插件的桌面卡片（desktop-card-window.ts），
 * 什么都不带是客户端
 */
const query = new URLSearchParams(location.search);
const view = query.get("view");
const island = view === "island";
const stage = view === "stage";
const library = view === "library";
const drag = view === "drag";
/** 插件的桌面卡片：哪个插件的哪一张（格式不对就当没给，什么都不画） */
const desktop = view === "desktop" ? { plugin: query.get("plugin") ?? "", card: query.get("card") ?? "" } : undefined;
const desktopOk = desktop && PLUGIN_ID.test(desktop.plugin) && /^[a-z][a-z0-9-]{0,31}$/.test(desktop.card);
const pinned = readPanelId(query.get("pin") ?? undefined);
document.documentElement.dataset.shell = shell;
if (island || stage || drag || desktop) document.documentElement.dataset.view = view ?? "";

// 点进插件页面（iframe）也算点了外面：开着的菜单、弹出框照常关（lib/iframe-press.ts）
pressOnFrameFocus(window, document, (type) => {
  const init = { bubbles: true, cancelable: true, composed: true, button: 0 };
  return type.startsWith("pointer")
    ? new PointerEvent(type, { ...init, pointerType: "mouse", isPrimary: true })
    : new MouseEvent(type, init);
});
/** 盖在桌面上的透明窗口（岛、舞台、拖影、桌面卡片）出错时什么都不画，别在桌面上糊一块错误页 */
const overlay = island || stage || drag || Boolean(desktop);

/**
 * 这个窗口要画的那一种页面：按需加载。岛、舞台、拖影、桌面卡片是透明的小窗口，
 * 不该为了一条黑条去解析 dockview、对话、Markdown 和全部设置页。
 */
async function page(settings: Settings, dock: unknown): Promise<ReactNode> {
  if (desktop) {
    if (!desktopOk) return null;
    const { DesktopApp } = await import("./components/desktop/desktop-app.tsx");
    return <DesktopApp initial={settings} plugin={desktop.plugin} card={desktop.card} />;
  }
  if (drag) {
    const { DragApp } = await import("./components/drag/drag-app.tsx");
    return <DragApp initial={settings} />;
  }
  if (library) {
    const { LibraryApp } = await import("./components/library/library-app.tsx");
    return <LibraryApp initial={settings} />;
  }
  if (stage) {
    const { StageApp } = await import("./components/stage/stage-app.tsx");
    return <StageApp initial={settings} />;
  }
  if (island) {
    const { IslandApp } = await import("./components/island/island-app.tsx");
    return <IslandApp initial={settings} />;
  }
  if (pinned) {
    const { PinApp } = await import("./components/pin/pin-app.tsx");
    return <PinApp panel={pinned} initial={settings} />;
  }
  const { App } = await import("./app.tsx");
  return <App initial={settings} savedDock={dock} />;
}

/** 启动时取设置没取到，隔这么久再试（服务刚起、端口还没听上时常见）；都没取到才算失败 */
const BOOT_WAITS_MS = [400, 1200] as const;

/** 先从本机服务拿到设置和上次的版面（同时取这个窗口的页面代码），再画；版面没拿到就用默认的 */
async function boot(): Promise<void> {
  const root = document.getElementById("root");
  let settings: Settings;
  let dock: unknown;
  try {
    [settings, dock] = await retrying(
      () =>
        Promise.all([
          getSettings(),
          pinned || island || stage || library || drag || desktop ? null : getLayout().catch(() => null),
        ]),
      BOOT_WAITS_MS,
    );
  } catch (err) {
    // 设置没取到（服务还没起好、连不上）：以前这里直接抛，整页是白的，没有字也没有重试。
    // 画出错的那一屏（带「重新加载」）；盖在桌面上的那几种窗口不画东西
    if (root && !overlay)
      createRoot(root).render(
        <I18nextProvider i18n={i18n}>
          <RootFallback failure={describeError(err)} reset={() => location.reload()} />
        </I18nextProvider>,
      );
    return;
  }
  const content = await page(settings, dock);
  if (!root) return;
  createRoot(root).render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <TipGroup>
          <ErrorBoundary scope={`root:${view ?? (pinned ? "pin" : "client")}`} fallback={overlay ? null : RootFallback}>
            {content}
          </ErrorBoundary>
          <Toaster />
        </TipGroup>
      </QueryClientProvider>
    </I18nextProvider>,
  );
}

void boot();
