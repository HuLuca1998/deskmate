import { BrowserWindow, dialog, shell } from "electron";
import { createAgentStackWith } from "./agent-stack-core.ts";
import { createMcp } from "./mcp/electron.ts";
import type { PluginService } from "./modules/plugins/service.ts";

/**
 * 客户端里的 agent 这一摞：装配在 agent-stack-core.ts，这里只给 Electron 才有的——
 * 钥匙串和命令行桥（mcp/electron.ts）、选文件夹框、在访达中显示。
 */
export function createAgentStack(
  opts: Omit<Parameters<typeof createAgentStackWith>[0], "host"> & {
    plugins: () => PluginService | undefined;
    /** 编好的主进程所在目录（MCP 的桥在它下面的 cli/） */
    here: string;
  },
) {
  return createAgentStackWith({
    ...opts,
    host: {
      mcp: (log) => createMcp({ ...opts, log }),
      folders: {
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
    },
  });
}
