import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { readPanelId } from "../../server/src/contract/pins.ts";
import { PLUGIN_ID } from "../../server/src/contract/plugins/manifest.ts";
import { getLayout } from "./api/dock.ts";
import { getSettings } from "./api/settings.ts";
import { App } from "./app.tsx";
import { DesktopApp } from "./components/desktop/desktop-app.tsx";
import { DragApp } from "./components/drag/drag-app.tsx";
import { ErrorBoundary } from "./components/errors/error-boundary.tsx";
import { RootFallback } from "./components/errors/fallbacks.tsx";
import { IslandApp } from "./components/island/island-app.tsx";
import { LibraryApp } from "./components/library/library-app.tsx";
import { PinApp } from "./components/pin/pin-app.tsx";
import { StageApp } from "./components/stage/stage-app.tsx";
import { Toaster } from "./components/ui/sonner.tsx";
import { i18n } from "./i18n/index.ts";
import "dockview-react/dist/styles/dockview.css";
import "./index.css";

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
if (island || stage || drag || desktop) document.documentElement.dataset.view = view ?? "";
/** 盖在桌面上的透明窗口（岛、舞台、拖影、桌面卡片）出错时什么都不画，别在桌面上糊一块错误页 */
const overlay = island || stage || drag || Boolean(desktop);

/** 先从本机服务拿到设置和上次的版面，再画；版面没拿到就用默认的 */
async function boot(): Promise<void> {
  const [settings, dock] = await Promise.all([
    getSettings(),
    pinned || island || stage || library || drag || desktop ? null : getLayout().catch(() => null),
  ]);
  const root = document.getElementById("root");
  if (!root) return;
  createRoot(root).render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <ErrorBoundary scope={`root:${view ?? (pinned ? "pin" : "client")}`} fallback={overlay ? null : RootFallback}>
          {desktop ? (
            desktopOk ? (
              <DesktopApp initial={settings} plugin={desktop.plugin} card={desktop.card} />
            ) : null
          ) : drag ? (
            <DragApp initial={settings} />
          ) : library ? (
            <LibraryApp initial={settings} />
          ) : stage ? (
            <StageApp initial={settings} />
          ) : island ? (
            <IslandApp initial={settings} />
          ) : pinned ? (
            <PinApp panel={pinned} initial={settings} />
          ) : (
            <App initial={settings} savedDock={dock} />
          )}
        </ErrorBoundary>
        <Toaster position="bottom-right" />
      </QueryClientProvider>
    </I18nextProvider>,
  );
}

void boot();
