import type { AgentId } from "../../contract/chat/views.ts";
import type { AgentAdapter } from "./adapter.ts";
import { agy } from "./agy.ts";
import { codex } from "./codex.ts";

export type { AgentAdapter } from "./adapter.ts";

/** 认识的 ACP agent：一家一个文件（怎么加一家见 adapter.ts） */
export const AGENTS: Record<AgentId, AgentAdapter> = { codex, agy };
