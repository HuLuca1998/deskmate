import { app, Menu } from "electron";

/**
 * macOS 顶上的应用菜单。按系统的习惯：「设置…」是 ⌘,（docs/rules/06-ui.md §5），
 * 编辑菜单留着，不然输入框里 ⌘C ⌘V 不灵。
 */
export function installAppMenu(openSettings: () => void): void {
  const menu = Menu.buildFromTemplate([
    {
      label: app.name,
      submenu: [
        { role: "about", label: "关于 Deskmate" },
        { type: "separator" },
        { label: "设置…", accelerator: "CmdOrCtrl+,", click: openSettings },
        { type: "separator" },
        { role: "hide", label: "隐藏 Deskmate" },
        { role: "hideOthers", label: "隐藏其他" },
        { role: "unhide", label: "全部显示" },
        { type: "separator" },
        { role: "quit", label: "退出 Deskmate" },
      ],
    },
    { role: "editMenu", label: "编辑" },
    { role: "windowMenu", label: "窗口" },
  ]);
  Menu.setApplicationMenu(menu);
}
