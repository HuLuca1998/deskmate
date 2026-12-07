import { type BaseWindow, Menu } from "electron";
import type { MenuLabels } from "../i18n/app-menu.ts";

/**
 * macOS 顶上的应用菜单。按系统的习惯：「设置…」是 ⌘,（docs/rules/06-ui.md §5），
 * 编辑菜单留着，不然输入框里 ⌘C ⌘V 不灵。「窗口」里的「关闭」（⌘W）不用系统自带的那项，
 * 交给 onClose 按哪个窗口在前分派（close-key.ts）。语言变了就重建一次（system-shell.ts）。
 */
export function installAppMenu(
  labels: MenuLabels,
  openSettings: () => void,
  onClose: (focused: BaseWindow | undefined) => void,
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
    {
      label: labels.window,
      submenu: [
        { role: "minimize", label: labels.minimize },
        { role: "zoom", label: labels.zoom },
        { type: "separator" },
        {
          label: labels.close,
          accelerator: "CmdOrCtrl+W",
          click: (_item, focused) => onClose(focused),
        },
        { type: "separator" },
        { role: "front", label: labels.front },
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);
}
