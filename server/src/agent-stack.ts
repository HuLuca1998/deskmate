import { createChat } from "./chat/electron.ts";
import type { EventHub } from "./http/events-hub.ts";
import { createMcp } from "./mcp/electron.ts";
import { createEnvironment } from "./modules/environment/create.ts";
import type { PluginService } from "./modules/plugins/service.ts";
import { fakeChatLaunch } from "./selfcheck/chat-agent.ts";
import type { DeskmateHome } from "./store/home.ts";

/**
 * agent 这一摞，按依赖的先后起：环境（adr-018，读一次主人的完整环境，起进程前都先等它）→
 * MCP 网关（adr-016，插件的工具、主人加的服务）→ 对话（adr-017，经 ACP 和 agent 对话，每个对话挂一个网关）。
 */
export function createAgentStack(opts: {
  home: DeskmateHome | undefined;
  events: EventHub;
  packaged: boolean;
  plugins: () => PluginService | undefined;
  /** 编好的主进程所在目录（MCP 的桥在它下面的 cli/） */
  here: string;
  version: string;
  /** 自查：换成进程内的假 agent，不起主人的 codex、agy */
  fakeChat: boolean;
}) {
  const environment = createEnvironment(opts);
  void environment.start();
  const mcp = createMcp({ ...opts, log: (line) => console.error(line) });
  const chat = createChat({
    ...opts,
    mcp,
    resolve: (bin) => environment.resolve(bin),
    launch: opts.fakeChat ? fakeChatLaunch : undefined,
  });
  return { environment, mcp, chat };
}
