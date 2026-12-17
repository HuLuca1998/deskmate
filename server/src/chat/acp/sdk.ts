import type * as Acp from "@agentclientprotocol/sdk";

/**
 * ACP 库按需加载（adr-035 §5.5）：它连同 zod 一加载就占主进程约 20MB，没开对话的时候用不着。
 * 起 agent 之前 await loadAcp()，之后同步用 acp()。
 */
let mod: typeof Acp | undefined;

export async function loadAcp(): Promise<typeof Acp> {
  mod ??= await import("@agentclientprotocol/sdk");
  return mod;
}

/** 已经 loadAcp() 过才能调 */
export function acp(): typeof Acp {
  if (!mod) throw new Error("ACP SDK not loaded: await loadAcp() first");
  return mod;
}
