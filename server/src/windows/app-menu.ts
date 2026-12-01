import { Menu } from "electron";
import type { MenuLabels } from "../i18n/app-menu.ts";

/**
 * macOS 顶上的应用菜单。按系统的习惯：「设置…」是 ⌘,（docs/rules/06-ui.md §5），
 * 编辑菜单留着，不然输入框里 ⌘C ⌘V 不灵。语言变了就重建一次（index.ts）。
 */
export function installAppMenu(
  labels: MenuLabels,
  openSettings: () => void,
): void {
  const menu = Menu.buildFromTemplate([
    {
      label: "Deskmate",
      submenu: [
        { role: "about", label: labels.about },
        { type: "separator" },
        {
          label: labels.settings,
          accelerator: "CmdOrCtrl+,",
          click: openSettings,
        },
        { type: "separator" },
        { role: "hide", label: labels.hide },
        { role: "hideOthers", label: labels.hideOthers },
        { role: "unhide", label: labels.unhide },
        { type: "separator" },
        { role: "quit", label: labels.quit },
      ],
    },
    { role: "editMenu", label: labels.edit },
    { role: "windowMenu", label: labels.window },
  ]);
  Menu.setApplicationMenu(menu);
}
