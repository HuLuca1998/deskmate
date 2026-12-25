import type { SessionSetup } from "./acp/link.ts";
import type { AgentAdapter } from "./agents/index.ts";

/**
 * 起 agent 进程、建会话时要多带的东西（live.ts 用）：纯函数，不碰连接。
 */

/**
 * 起进程时多放进环境的：项目环境变量、不许用自带子 agent 的开关、压缩线。
 * base 是主人登录 shell 的那份环境（起进程真用的底）：适配要在主人自己的 CODEX_CONFIG 上并，
 * 拿 app 自己的 process.env 当底的话，从 Dock 启动时读不到 ~/.zshrc 里 export 的那份，主人的设置会被整份顶掉。
 */
export function launchEnv(
  agent: AgentAdapter,
  o: {
    base: Record<string, string | undefined>;
    project: Record<string, string> | undefined;
    /** 走 Deskmate 派活：关掉这家自带的子 agent */
    bridged: boolean;
    compactAt: number | undefined;
  },
): Record<string, string> | undefined {
  const base = { ...o.base, ...o.project };
  const native = o.bridged ? agent.noNativeAgentsEnv?.(base) : undefined;
  const compact =
    o.compactAt === undefined
      ? undefined
      : agent.compactEnv?.(o.compactAt, { ...base, ...native });
  const extra = { ...o.project, ...native, ...compact };
  return Object.keys(extra).length > 0 ? extra : undefined;
}

/** 建会话、接会话要多带的：系统提示词按这家的写法放，拦自带子 agent 的目录让适配写好再挂 */
export function sessionSetup(
  agent: AgentAdapter,
  bridge: { systemPrompt?: string; agentDir?: string } | undefined,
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
