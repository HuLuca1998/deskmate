import os from "node:os";
import type { Launch } from "./chat/acp/process.ts";
import { createChat } from "./chat/electron.ts";
import { readyChildEnv } from "./env/child-env.ts";
import type { EventHub } from "./http/events-hub.ts";
import { createMcp } from "./mcp/electron.ts";
import { CodexService } from "./modules/codex/service.ts";
import { createEnvironment } from "./modules/environment/create.ts";
import type { PluginService } from "./modules/plugins/service.ts";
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
  /** 自查：换成进程内的假 agent，不起主人的 codex、agy；正式启动不给（自查的代码也就不加载） */
  fakeLaunch?: Launch | undefined;
}) {
  const environment = createEnvironment(opts);
  void environment.start();
  const mcp = createMcp({ ...opts, log: (line) => console.error(line) });
  const chat = createChat({
    ...opts,
    mcp,
    resolve: (bin) => environment.resolve(bin),
    launch: opts.fakeLaunch,
  });
  mcp.service.origin = (token) => chat.sessions?.originOfMount(token);
  mcp.service.askOwner = async (token, tool) =>
    chat.sessions?.askTool(token, tool);
  // 派子 agent 和目标的工具（adr-026）：挂载属于哪个对话，就按那个对话在树里的位置、有没有目标给
  mcp.service.kernel = {
    list(token) {
      const session = chat.sessions.originOfMount(token)?.session;
      return session
        ? [...chat.dispatch.tools(session), ...chat.goals.tools(session)].map(
            (t) => ({ ...t }),
          )
        : [];
    },
    call(token, name, args) {
      const session = chat.sessions.originOfMount(token)?.session;
      if (!session) return undefined;
      const done =
        chat.dispatch.call(session, name, args) ??
        chat.goals.call(session, name, args);
      return done
        ? Promise.resolve(done).then((r) => ({
            content: [{ type: "text", text: r.text }],
            isError: r.isError,
          }))
        : undefined;
    },
  };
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
