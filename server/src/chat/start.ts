import type { SessionSetup } from "./acp/link.ts";
import type { Command } from "./acp/process.ts";
import type { AgentAdapter } from "./agents/index.ts";

/** 起一个对话的 agent 进程、建和接会话要带的东西（live.ts 用） */

/** 派活走 Deskmate 时多带的（adr-026 §3.2） */
export interface Bridge {
  systemPrompt?: string;
  agentDir?: string;
}

/** 怎么起这家：项目环境变量只差进环境；要和主人已有的设置并在一起的，等 process.ts 给出进程真正的环境再算 */
export function agentCommand(
  agent: AgentAdapter,
  want: {
    project: Record<string, string> | undefined;
    /** 压缩线 */
    line: number | undefined;
    /** 不许用自带子 agent（走 Deskmate 派活时） */
    noNative: boolean;
  },
): Command {
  return {
    command: agent.command,
    args: agent.args,
    ...(want.project ? { env: want.project } : {}),
    merge: (base) => {
      const native = want.noNative ? agent.noNativeAgentsEnv?.(base) : {};
      const compact =
        want.line === undefined
          ? {}
          : agent.compactEnv?.(want.line, { ...base, ...native });
      return { ...native, ...compact };
    },
  };
}

/** 建会话、接会话要多带的：系统提示词按这家的写法放，拦自带子 agent 的目录让适配写好再挂 */
export function sessionSetup(
  agent: AgentAdapter,
  bridge: Bridge | undefined,
): SessionSetup | undefined {
  if (!bridge) return undefined;
  const setup: SessionSetup = {};
  if (bridge.systemPrompt !== undefined) {
    setup.systemPrompt = bridge.systemPrompt;
    const meta = agent.systemPromptMeta?.(bridge.systemPrompt);
    if (meta) setup.meta = meta;
  }
  if (bridge.agentDir !== undefined && agent.noNativeAgentsDir)
    try {
      setup.dirs = [agent.noNativeAgentsDir(bridge.agentDir)];
    } catch {
      // 目录写不了：少一道硬拦，系统提示词和事件流里的认定还在
    }
  return setup;
}
