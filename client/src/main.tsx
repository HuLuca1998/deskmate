import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { readSettings } from "../../server/src/contract/settings.ts";
import { App } from "./app.tsx";
import { i18n } from "./i18n/index.ts";
import "dockview-react/dist/styles/dockview.css";
import "./index.css";

/** 先从主进程拿到设置和上次的版面，再画；主进程给的也过一遍检查 */
async function boot(): Promise<void> {
  const [settings, dock] = await Promise.all([window.deskmate.getSettings(), window.deskmate.getDock()]);
  const root = document.getElementById("root");
  if (!root) return;
  createRoot(root).render(
    <I18nextProvider i18n={i18n}>
      <App initial={readSettings(settings)} savedDock={dock} />
    </I18nextProvider>,
  );
}

void boot();
