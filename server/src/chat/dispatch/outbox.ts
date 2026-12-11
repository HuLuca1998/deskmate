import { randomUUID } from "node:crypto";
import {
  arr,
  isRec,
  lit,
  num,
  type Out,
  obj,
  type Shape,
  str,
} from "../../contract/chat/shape.ts";
import type { JsonFile } from "../../store/json-file.ts";

/**
 * 发给上级的通知（adr-026 §3.4）：先落盘再投递，投成功了才删。app 重启后没投出去的还在。
 * 每条有编号，同一条不投两次。存盘读回来逐项检查，坏的一条丢掉。
 */

export const NOTICE_KINDS = [
  /** 这一路活交了：body 里 result 是做完、出错、用尽还是被停，report 是它最后一条消息 */
  "finished",
  /** 下级要权限：等上级答 */
  "needs_decision",
  /** 下级有问题要回答 */
  "needs_answer",
] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

const record: Shape<Record<string, unknown>> = (v) =>
  isRec(v) ? v : undefined;
const notice = obj({
  id: str(64),
  to: str(64),
  from: str(64),
  kind: lit(NOTICE_KINDS),
  body: record,
  at: num,
});
export type Notice = Out<typeof notice>;

export class Outbox {
  private readonly file: JsonFile;
  private list: Notice[];

  constructor(file: JsonFile) {
    this.file = file;
    const raw = file.read() as { notices?: unknown } | null;
    this.list = arr(notice, 10_000)(raw?.notices) ?? [];
  }

  add(n: Omit<Notice, "id" | "at">): Notice {
    const full: Notice = { ...n, id: randomUUID(), at: Date.now() };
    this.list.push(full);
    this.save();
    return full;
  }

  /** 还没投出去的，按来的先后 */
  pending(to: string): Notice[] {
    return this.list.filter((n) => n.to === to);
  }

  /** 投成功了 */
  done(ids: readonly string[]): void {
    if (ids.length === 0) return;
    const gone = new Set(ids);
    this.list = this.list.filter((n) => !gone.has(n.id));
    this.save();
  }

  /** 按条件丢掉（对话删了、重启后答不回去的请求） */
  drop(match: (n: Notice) => boolean): void {
    const kept = this.list.filter((n) => !match(n));
    if (kept.length === this.list.length) return;
    this.list = kept;
    this.save();
  }

  private save(): void {
    this.file.write({ notices: this.list });
  }
}
