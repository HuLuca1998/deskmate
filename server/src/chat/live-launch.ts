import type { AskContent, ChatEvent } from "../contract/chat/events.ts";
import { isRec } from "../contract/chat/shape.ts";
import type { Settled } from "../modules/owner/service.ts";
import type { SessionSetup } from "./acp/link.ts";
import { CommandMissing } from "./acp/process.ts";
import type { AgentAdapter } from "./agents/index.ts";

/**
 * 起 agent 进程、建会话时要多带的东西，网关工具的自动放行、主人的答复怎么回（live.ts 用）：纯函数，不碰连接。
 */

/** 派活走 Deskmate 时多带的（adr-026 §3.2） */
export interface Bridge {
  systemPrompt?: string;
  agentDir?: string;
}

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

/** 这次权限请求是不是在问我们网关的工具：是就回「允许这一次」那一项的 id */
export function gatewayAllow(
  params: unknown,
  ask: AskContent,
  agent: AgentAdapter,
): string | undefined {
  if (!isRec(params) || !isRec(params.toolCall)) return undefined;
  if (!agent.gatewayTool?.(params.toolCall) || ask.kind !== "permission")
    return undefined;
  return ask.options.find((o) => o.kind === "allow_once")?.id;
}

/** 主人填完（或没填）提问表单，按 ACP 的写法回给 agent */
export function elicitReply(got: Settled) {
  if (got.state !== "answered" || got.answer.kind !== "form")
    return { action: "cancel" };
  const { action, content } = got.answer;
  return content && action === "accept" ? { action, content } : { action };
}

/** 主人对权限请求的答复，按 ACP 的写法回给 agent；没答就是取消 */
export function permissionReply(got: Settled) {
  return got.state === "answered" && got.answer.kind === "permission"
    ? { outcome: { outcome: "selected", optionId: got.answer.optionId } }
    : { outcome: { outcome: "cancelled" } };
}

export const message = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

/**
 * 起进程用的工作目录不在了（项目的文件夹被删、挪走）。不先拦下的话 Node 只报一句
 * 「spawn <命令> ENOENT」——说的是命令，其实缺的是目录，主人会以为 agent 没装
 */
export class DirMissing extends Error {
  readonly dir: string;
  constructor(dir: string) {
    super(`working directory does not exist: ${dir}`);
    this.dir = dir;
  }
}

/** 轮外起进程（新建对话时）到点还没好：握手、建会话卡住了，已经把正在起的收掉 */
export class StartTimeout extends Error {
  constructor() {
    super("agent did not finish starting in time");
  }
}

/** 出错事件的 detail 最长这么多（contract/chat/events.ts 的 error）：超了的整项会被收的一端丢掉，原因就没了 */
const DETAIL_MAX = 4000;

/** 太长的原因留头留尾：开头是哪里错了，末尾是 stderr 最后几行 */
const fit = (text: string) =>
  text.length <= DETAIL_MAX
    ? text
    : `${text.slice(0, DETAIL_MAX / 2 - 1)}…${text.slice(-DETAIL_MAX / 2)}`;

/** 起进程、跑一轮出的错记成哪一条：文件夹不在了、命令不在了、迟迟没启动好的单说，别的都是「没能启动或回应」带原因 */
export function failure(err: unknown): Extract<ChatEvent, { type: "error" }> {
  const t = Date.now();
  if (err instanceof StartTimeout)
    return { t, type: "error", key: "err.chat.startTimeout" };
  const [key, detail] =
    err instanceof DirMissing
      ? ["err.chat.dirMissing", err.dir]
      : err instanceof CommandMissing
        ? ["err.chat.commandMissing", err.command]
        : ["err.chat.agentFailed", message(err)];
  return { t, type: "error", key, detail: fit(detail) };
}
