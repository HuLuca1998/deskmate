import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { readPanelId } from "../../server/src/contract/pins.ts";
import { getLayout } from "./api/dock.ts";
import { getSettings } from "./api/settings.ts";
import { App } from "./app.tsx";
import { PinApp } from "./components/pin/pin-app.tsx";
import { Toaster } from "./components/ui/sonner.tsx";
import { i18n } from "./i18n/index.ts";
import "dockview-react/dist/styles/dockview.css";
import "./index.css";

/** 缓存：不自己重试、不在窗口回到前台时重取——变化靠推送（docs/rules/15-api.md §6） */
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});

/** 地址里带 ?pin=<面板> 的是固定在桌面上的小窗口（server/src/windows/pin-window.ts），只画那一个面板 */
const pinned = readPanelId(new URLSearchParams(location.search).get("pin") ?? undefined);

/** 先从本机服务拿到设置和上次的版面，再画；版面没拿到就用默认的 */
async function boot(): Promise<void> {
  const [settings, dock] = await Promise.all([getSettings(), pinned ? null : getLayout().catch(() => null)]);
  const root = document.getElementById("root");
  if (!root) return;
  createRoot(root).render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        {pinned ? <PinApp panel={pinned} initial={settings} /> : <App initial={settings} savedDock={dock} />}
        <Toaster position="bottom-right" />
      </QueryClientProvider>
    </I18nextProvider>,
  );
}

void boot();
