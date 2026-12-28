import type { AskContent, ChatEvent } from "../contract/chat/events.ts";
import type { SessionStatus } from "../contract/chat/views.ts";
import type { OwnerService, Settled } from "../modules/owner/service.ts";
import type { MetaPatch } from "./acp/normalize.ts";
import type { Launch } from "./acp/process.ts";
import type { Bridge } from "./live-launch.ts";
import type { StoredSession } from "./store.ts";

/** 一个连着的对话（live.ts）要外面给的东西 */
export interface LiveDeps {
  launch: Launch;
  version: string;
  owner: OwnerService;
  /** 存盘里的这个对话（每次取最新的） */
  stored(): StoredSession;
  /**
   * 这个对话以前有过别的轮次（正在跑的这一轮不算）。一轮都没有过的，agent 那边接不上旧会话也没丢什么：
   * 不提「之前说过的它不记得了」
   */
  hadTurns(): boolean;
  /** 记一条事件；now 要马上推 */
  record(event: ChatEvent, now?: boolean): void;
  meta(patch: MetaPatch & { acpId?: string }): void;
  status(status: SessionStatus): void;
  /** 这个对话的 MCP 挂载（ACP mcpServers 的写法），按 agent 支不支持 http 挑 */
  mcpServers(http: boolean): unknown[];
  cwd(): string;
  /** 起进程前要备好的（工作目录被清掉了就重开，adr-031 §5）；出错不挡起进程 */
  ready?(): Promise<void>;
  idleMs: number;
  quietMs?: number;
  /** 点了停止之后等 agent 多久，到点还在跑就关连接（测试调短） */
  stopGraceMs?: number;
  /** 轮外起进程最多等多久，到点还没好就收掉报错（测试调短） */
  startMs?: number;
  /**
   * 派活走 Deskmate 时（adr-026 §3.2）每次开进程问一遍：要追加的系统提示词（规矩、角色），
   * 和留给这家 agent 写文件的目录（拦自带子 agent 的钩子之类）。不给这个函数、或回 undefined，就是老样子
   */
  bridge?(): Bridge | undefined;
  /** 起进程时多放进环境的（项目环境变量的值，adr-031 §2）；不放进对话、不进系统提示词 */
  env?(): Promise<Record<string, string> | undefined> | undefined;
  /** 主人给这个对话定的压缩线（token 数）；没定回 undefined，由 agent 自己定 */
  compactAt?(): number | undefined;
  /** 硬开关漏了：这家 agent 还是用了自带的子 agent（适配认出来的） */
  nativeAgent?(): void;
  /** 一轮结束了（含轮外的话说完）：记录已经记好 */
  turnEnd?(stop: string): void;
  /**
   * 这个请求不找主人、改交给别人答（adr-026 §3.5：子对话的决策交给上级 agent）：回那个答复；
   * 回 undefined 照旧开卡片等主人。卡片和答复照样记在这个对话里
   */
  route?(ask: AskContent, signal: AbortSignal): Promise<Settled> | undefined;
  /** 名下没答的请求一并作废（这一轮停了、进程没了）：改交出去的那些由接手的一方收掉 */
  settle?(state: "expired" | "cancelled"): void;
}
