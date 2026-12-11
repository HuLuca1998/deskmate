import { BrowserWindow, dialog } from "electron";

/** 外壳的选文件夹框：挂在拿着焦点的窗口上；取消回 undefined（浏览器里界面有自己的选框） */
export async function pickFolder(): Promise<string | undefined> {
  const parent = BrowserWindow.getFocusedWindow();
  const options: Electron.OpenDialogOptions = {
    properties: ["openDirectory", "createDirectory"],
  };
  const r = parent
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options);
  return r.canceled ? undefined : r.filePaths[0];
}
