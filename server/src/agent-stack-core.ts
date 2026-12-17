import os from "node:os";
import type { Launch } from "./chat/acp/process.ts";
import { type Chat, createChatWith } from "./chat/create.ts";
import { wireMcp } from "./chat/wire-mcp.ts";
import { readyChildEnv } from "./env/child-env.ts";
import type { EventHub } from "./http/events-hub.ts";
import type { McpBundle } from "./mcp/create.ts";
import { CodexService } from "./modules/codex/service.ts";
import { createEnvironment } from "./modules/environment/create.ts";
import type { EnvironmentService } from "./modules/environment/service.ts";
import type { Vault } from "./modules/mcp/secrets.ts";
import type { PluginService } from "./modules/plugins/service.ts";
import type { DeskmateHome } from "./store/home.ts";
import type { Supervisor } from "./supervisor/supervisor.ts";

/** 只有装的一方才给得出的几样：客户端给 Electron 的，无头服务给空的或纯 Node 的 */
export interface StackHost {
  /** MCP 登记表怎么装（密钥加密、stdio 的桥各家不同） */
  mcp(log: (line: string) => void): McpBundle;
  /** 选文件夹（没有就回 undefined）、在访达中显示 */
  folders: Parameters<typeof createChatWith>[0]["host"];
  /** 环境页「在终端里打开」：不给就用系统的终端 */
  openInTerminal?: (command: string) => Promise<void>;
}

/**
 * agent 这一摞，按依赖的先后起（不碰 Electron，客户端和无头服务的真 agent 模式共用，product.md 第 117 条）：环境（adr-018，读一次主人的完整环境，起进程前都先等它）→
 * MCP 网关（adr-016，插件的工具、主人加的服务）→ 对话（adr-017，经 ACP 和 agent 对话，每个对话挂一个网关）。
 */
export function createAgentStackWith(opts: {
  host: StackHost;
  /** 开着的插件（开场带入、MCP 条目要看）；还没装好时回 undefined */
  plugins: () => PluginService | undefined;
  /** 不马上读主人的 shell 环境、不查新版本（测试装配用）；默认马上开始 */
  idle?: boolean;
  home: DeskmateHome | undefined;
  events: EventHub;
  packaged: boolean;
  version: string;
  /** 测试：换成不读主人 shell、PATH 指向空目录的环境（界面上每样依赖都是缺的，按钮都看得到） */
  environment?: EnvironmentService;
  /** 自查：换成进程内的假 agent，不起主人的 codex、agy；正式启动不给（自查的代码也就不加载） */
  fakeLaunch?: Launch | undefined;
  /** 子进程看护器：agent 进程经它起 */
  supervisor?: Supervisor;
  /** 项目环境变量的值怎么加密（adr-031 §2） */
  vault?: Vault;
}) {
  const environment =
    opts.environment ??
    createEnvironment({
      ...opts,
      ...(opts.host.openInTerminal
        ? { openInTerminal: opts.host.openInTerminal }
        : {}),
    });
  // 替身不扫本机：界面自查要看的就是「都缺」的样子
  if (!opts.idle && !opts.environment) void environment.start();
  const mcp = opts.host.mcp((line) => console.error(line));
  const chat: Chat = createChatWith({
    ...opts,
    host: opts.host.folders,
    mcp,
    resolve: (bin) => environment.resolve(bin),
    launch: opts.fakeLaunch,
  });
  // 挂载归属、就地问主人、派子 agent 和目标的工具（adr-026）
  wireMcp(mcp.service, chat, opts.plugins);
  // Codex 自己的配置（product.md 第 92 条）：CODEX_HOME 看主人 shell 里的
  const codex = new CodexService({
    home: os.homedir(),
    // DESKMATE_CODEX_HOME：自查换成样例配置（同 DESKMATE_HOME 的做法）
    env: async () => {
      const env = await readyChildEnv();
      const sample = process.env.DESKMATE_CODEX_HOME;
      return sample ? { ...env, CODEX_HOME: sample } : env;
    },
    events: opts.events,
  });
  // 改了 codex 的配置（模型表、服务商）：Codex 的模型表重拉（adr-019 §1）
  opts.events.subscribe((e) => {
    if (e.type === "codex.changed") chat.agents.refreshIfCached("codex");
  });
  return { environment, mcp, chat, codex };
}
