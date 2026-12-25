import type { EventType, ServerEvent } from "../contract/api/events.ts";

/** 留多少条给断线重连的补发（docs/rules/15-api.md §6） */
export const REPLAY_WINDOW = 200;

/**
 * 推送的总线：发事件、记序号、留最近 REPLAY_WINDOW 条、通知所有连着的流。
 * 业务层只管 publish，不认识 HTTP 和 SSE。
 */
/**
 * 只在当时有用、不留给重连补发的事件：舞台的形变带着整窗截图（几百 KB），本来就有过期判断，
 * 留在补发窗口里只是让主进程常驻几 MB、挤掉别的事件。
 */
const TRANSIENT: ReadonlySet<EventType> = new Set([
  "ping",
  "stage.open",
  "stage.close",
  "stage.clear",
]);

export class EventHub {
  private seq = 0;
  private recent: ServerEvent[] = [];
  private readonly listeners = new Set<(event: ServerEvent) => void>();
  private readonly texts = new WeakMap<ServerEvent, string>();
  /** 连着的推送流，按种类数（"sse" 命令行、"ws" 窗口）；进程内的订阅不算 */
  private readonly open = new Map<string, number>();

  /** 最近一条的序号：重建的客户端窗口从这之后补收（adr-035 §5.4） */
  get lastSeq(): number {
    return this.seq;
  }

  publish(type: EventType, payload: unknown = null): ServerEvent {
    this.seq += 1;
    const event: ServerEvent = {
      seq: this.seq,
      type,
      at: new Date().toISOString(),
      payload,
    };
    if (!TRANSIENT.has(type)) {
      this.recent.push(event);
      if (this.recent.length > REPLAY_WINDOW) this.recent.shift();
    }
    // 一个订阅者出错不连累别的订阅者，也不冒回发事件的业务代码
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (err) {
        console.warn(`[events] ${type} listener failed:`, err);
      }
    }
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

  /** kind 给了就是一条对外的推送流，计进那一种的连接数；不给是进程内的订阅 */
  subscribe(listener: (event: ServerEvent) => void, kind?: string): () => void {
    this.listeners.add(listener);
    if (kind) this.open.set(kind, this.streams(kind) + 1);
    return () => {
      if (this.listeners.delete(listener) && kind)
        this.open.set(kind, this.streams(kind) - 1);
    };
  }

  /** 某一种推送流现在连着几条（各有各的上限，互不占名额） */
  streams(kind: string): number {
    return this.open.get(kind) ?? 0;
  }

  /** 一个事件的 JSON：几条流发同一个事件时只序列化一次 */
  json(event: ServerEvent): string {
    let text = this.texts.get(event);
    if (text === undefined) {
      text = JSON.stringify(event);
      this.texts.set(event, text);
    }
    return text;
  }
}
