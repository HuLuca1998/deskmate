import { BrowserWindow, dialog, shell } from "electron";
import { type Chat, createChatWith } from "./create.ts";

/**
 * 客户端里的对话：装配在 chat/create.ts，这里只给 Electron 才有的两样（选文件夹框、在访达中显示）。
 */
export type { Chat };

export function createChat(
  opts: Omit<Parameters<typeof createChatWith>[0], "host">,
): Chat {
  return createChatWith({
    ...opts,
    host: {
      async pickFolder() {
        const parent = BrowserWindow.getFocusedWindow();
        const options: Electron.OpenDialogOptions = {
          properties: ["openDirectory", "createDirectory"],
        };
        const r = parent
          ? await dialog.showOpenDialog(parent, options)
          : await dialog.showOpenDialog(options);
        return r.canceled ? undefined : r.filePaths[0];
      },
      reveal: (dir) => shell.showItemInFolder(dir),
    },
  });
}
