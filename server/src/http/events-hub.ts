import type { EventType, ServerEvent } from "../contract/api/events.ts";

/** 留多少条给断线重连的补发（docs/rules/15-api.md §6） */
export const REPLAY_WINDOW = 200;

/**
 * 推送的总线：发事件、记序号、留最近 REPLAY_WINDOW 条、通知所有连着的流。
 * 业务层只管 publish，不认识 HTTP 和 SSE。
 */
export class EventHub {
  private seq = 0;
  private recent: ServerEvent[] = [];
  private readonly listeners = new Set<(event: ServerEvent) => void>();

  publish(type: EventType, payload: unknown = null): ServerEvent {
    this.seq += 1;
    const event: ServerEvent = {
      seq: this.seq,
      type,
      at: new Date().toISOString(),
      payload,
    };
    if (type !== "ping") {
      this.recent.push(event);
      if (this.recent.length > REPLAY_WINDOW) this.recent.shift();
    }
    for (const listener of this.listeners) listener(event);
    return event;
  }

  /**
   * 断线重连：last 之后的事件。落后太多（中间有补不上的）就回 "reset"，收的一端整个重取。
   * last 比现在的序号还大（server 重启过）也算补不上。
   */
  since(last: number): ServerEvent[] | "reset" {
    if (last > this.seq) return "reset";
    if (last === this.seq) return [];
    const first = this.recent[0]?.seq ?? this.seq + 1;
    if (last < first - 1) return "reset";
    return this.recent.filter((e) => e.seq > last);
  }

  subscribe(listener: (event: ServerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get streams(): number {
    return this.listeners.size;
  }
}
