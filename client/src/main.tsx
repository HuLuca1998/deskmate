import { createRoot } from "react-dom/client";
import { readSettings } from "../../server/src/contract/settings.ts";
import { App } from "./app.tsx";
import "dockview-react/dist/styles/dockview.css";
import "./styles/base.css";
import "./styles/dock.css";
import "./styles/menu.css";
import "./styles/home.css";
import "./styles/settings.css";
import "./styles/about.css";

/** 先从主进程拿到设置和上次的版面，再画；主进程给的也过一遍检查 */
async function boot(): Promise<void> {
  const [settings, dock] = await Promise.all([
    window.deskmate.getSettings(),
    window.deskmate.getDock(),
  ]);
  const root = document.getElementById("root");
  if (!root) return;
  createRoot(root).render(
    <App initial={readSettings(settings)} savedDock={dock} />,
  );
}

void boot();
