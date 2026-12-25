import type { ServerEvent } from "../contract/api/events.ts";
import { record } from "../contract/chat/shape.ts";
import type { EventHub } from "../http/events-hub.ts";

/**
 * 视图页面订「这个对话有新事」（插件接口 3.2，adr-037 §7）：听对话的推送，变了合一批只推给这个页面，
 * 内容由页面自己来取。没人订就不听；页面关了就停。不起插件进程。
 */

const DEBOUNCE_MS = 500;

interface Watch {
  id: string;
  frame: string;
  session: string;
  timer?: ReturnType<typeof setTimeout>;
}

export class ChatWatch {
  private readonly watches = new Map<string, Watch>();
  private off: (() => void) | undefined;
  private readonly d: {
    events: EventHub;
    /** 这个对话和它派出去的整棵；对话没了回空 */
    tree(session: string): string[];
    notify(id: string, frame: string): void;
    debounceMs?: number;
  };

  constructor(deps: ChatWatch["d"]) {
    this.d = deps;
  }

  set(id: string, frame: string, session: string): void {
    this.stop(id, frame);
    this.watches.set(`${id}\n${frame}`, { id, frame, session });
    this.off ??= this.d.events.subscribe((e) => this.on(e));
  }

  stop(id: string, frame: string): void {
    const key = `${id}\n${frame}`;
    clearTimeout(this.watches.get(key)?.timer);
    this.watches.delete(key);
    if (this.watches.size === 0) {
      this.off?.();
      this.off = undefined;
    }
  }

  stopAll(): void {
    for (const w of [...this.watches.values()]) this.stop(w.id, w.frame);
  }

  private on(e: ServerEvent): void {
    const p = record(e.payload);
    const changed =
      e.type === "sessions.event"
        ? p?.sessionId
        : e.type === "sessions.meta"
          ? p?.id
          : undefined;
    // 清单增删（派出新的一路）没有点名：都当可能有关
    if (changed === undefined && e.type !== "sessions.changed") return;
    for (const w of this.watches.values()) {
      if (w.timer) continue;
      if (
        typeof changed === "string" &&
        !this.d.tree(w.session).includes(changed)
      )
        continue;
      w.timer = setTimeout(() => {
        w.timer = undefined;
        this.d.notify(w.id, w.frame);
      }, this.d.debounceMs ?? DEBOUNCE_MS);
    }
  }
}
