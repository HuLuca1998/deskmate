import path from "node:path";
import { BrowserWindow, dialog, shell } from "electron";
import { readyChildEnv } from "../env/child-env.ts";
import type { EventHub } from "../http/events-hub.ts";
import { type MountEndpoints, mountServers } from "../modules/mcp/api.ts";
import type { McpService } from "../modules/mcp/service.ts";
import { OwnerService } from "../modules/owner/service.ts";
import { ProjectService } from "../modules/projects/service.ts";
import { SessionService } from "../modules/sessions/service.ts";
import { JsonFile } from "../store/json-file.ts";
import { type Launch, processLauncher, type Resolve } from "./acp/process.ts";
import { SessionStore } from "./store.ts";

/**
 * 把对话接进 app（adr-017）：Electron 的选文件夹框、在访达中显示从这里注入，
 * 存盘放专属数据目录（项目清单在 config/，对话和主人请求在 data/），MCP 挂载借登记表（adr-016）。
 * 三个 service 本身不碰 Electron，能在 node:test 里跑。
 */

/** 进程闲 10 分钟就关（adr-017 §3） */
const IDLE_MS = 10 * 60_000;

export interface Chat {
  projects: ProjectService;
  sessions: SessionService;
  owner: OwnerService;
  shutdown(): void;
}

export function createChat(opts: {
  home: { configDir: string; dataDir: string } | undefined;
  events: EventHub;
  mcp: { service: McpService; endpoints: MountEndpoints };
  version: string;
  /** 命令找哪一份、用什么环境（环境服务，adr-018） */
  resolve: Resolve;
  /** 自查换成进程内的假 agent（selfcheck/chat-agent.ts）：不起主人的 codex、agy，也就都当装了 */
  launch?: Launch;
}): Chat {
  const data = opts.home ? path.join(opts.home.dataDir, "sessions") : undefined;
  const ownerDir = opts.home
    ? path.join(opts.home.dataDir, "owner")
    : undefined;
  const owner = new OwnerService(
    new JsonFile(ownerDir, "requests-v1.json"),
    opts.events,
  );
  let sessions: SessionService | undefined;
  const projects = new ProjectService(
    new JsonFile(opts.home?.configDir, "projects-v1.json"),
    opts.events,
    {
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
      onRemoved: (id) => sessions?.removeProject(id),
    },
  );
  const mcp = opts.mcp.service;
  sessions = new SessionService({
    store: new SessionStore(data),
    projects: () => projects,
    owner,
    events: opts.events,
    launch: opts.launch ?? processLauncher(opts.resolve),
    version: opts.version,
    idleMs: IDLE_MS,
    async installed(command) {
      if (opts.launch) return true;
      // 启动时环境还在读：等读完再答，不然刚打开就列 agent 会全是「没装」
      await readyChildEnv();
      return opts.resolve(command) !== undefined;
    },
    mounts: {
      ensure: (label, token) =>
        token && mcp.mountOf(token)
          ? token
          : mcp.createMount(label, false).token,
      remove: (token) => {
        mcp.deleteMount(token);
      },
      servers: (token, http) => {
        const m = mountServers(opts.mcp.endpoints, token);
        return [http ? m.http : m.stdio];
      },
      async toolCount(token) {
        const mount = mcp.mountOf(token);
        return mount ? (await mcp.listFor(mount)).length : 0;
      },
    },
  });
  return {
    projects,
    sessions,
    owner,
    shutdown() {
      sessions?.shutdown();
      projects.flush();
      owner.flush();
    },
  };
}
