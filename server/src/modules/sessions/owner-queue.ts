import { randomUUID } from "node:crypto";
import type { StoredSession } from "../../chat/store.ts";
import type { Attachment } from "../../contract/chat/attachments.ts";
import { MAX_QUEUED, type QueuedSay } from "../../contract/chat/views.ts";

/**
 * 主人排着的话（product.md 第 157 条）：一轮进行中又发的话存在对话的存盘里，这一轮正常结束、对话空下来时
 * 由服务端发出去——界面关着、面板被挤掉、页面刷新了都照发。这里是存盘那一份怎么增删的纯部件，
 * 什么时候发在 SessionService（service.ts）。
 */

/** 排一句：at 是插到第几个（引导没送成放回原处用），不给就排在最后；排满了回 undefined */
export function enqueue(
  s: StoredSession,
  text: string,
  files: readonly Attachment[],
  at?: number,
): StoredSession | undefined {
  const queued = s.queued ?? [];
  if (queued.length >= MAX_QUEUED) return undefined;
  const say: QueuedSay = {
    id: randomUUID().slice(0, 12),
    text,
    ...(files.length ? { files: [...files] } : {}),
  };
  const i = at === undefined ? queued.length : Math.min(at, queued.length);
  return { ...s, queued: [...queued.slice(0, i), say, ...queued.slice(i)] };
}

/** 拿走一句（给了编号）或全部：回剩下的那份存盘和拿走的几句。拿空了就不再按着 */
export function dequeue(
  s: StoredSession,
  item?: string,
): { next: StoredSession; taken: QueuedSay[] } {
  const queued = s.queued ?? [];
  const taken =
    item === undefined ? queued : queued.filter((q) => q.id === item);
  const left = item === undefined ? [] : queued.filter((q) => q.id !== item);
  const { queued: _q, queueHeld: _h, ...rest } = s;
  const next: StoredSession =
    left.length === 0
      ? rest
      : { ...rest, queued: left, ...(s.queueHeld ? { queueHeld: true } : {}) };
  return { next, taken };
}

/**
 * 这一轮这样收场时，排着的先按住不发：主人点了停止（要刹车），或者出错了（agent 掉了登录、断网、进程退了，
 * 再发只会一句句都出错）。按住的等主人回来处理
 */
export const holdsQueue = (stop: string): boolean =>
  stop === "cancelled" || stop === "error";
