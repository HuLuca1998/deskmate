import type { ChatEvent, ToolPatch } from "../contract/chat/events.ts";

/**
 * 攒一下再写（adr-017 §4）：流式的正文、思考是很多小块，codex 的命令输出也是一段段来，
 * 一块一推会把推送的环形缓冲（200 条）挤满。这里把相邻的同类小块并起来，每 delay 毫秒交给 sink 一批。
 * 顺序不变：只并紧挨着的。
 */
export class Recorder {
  private buffer: ChatEvent[] = [];
  private timer: NodeJS.Timeout | undefined;
  private readonly sink: (events: ChatEvent[]) => void;
  private readonly delay: number;

  constructor(sink: (events: ChatEvent[]) => void, delay = 100) {
    this.sink = sink;
    this.delay = delay;
  }

  /** now：要马上让主人看到的（提问卡片、一轮结束）连同攒着的一起立刻交出去 */
  add(event: ChatEvent, now = false): void {
    const last = this.buffer[this.buffer.length - 1];
    const merged = last ? merge(last, event) : undefined;
    if (merged) this.buffer[this.buffer.length - 1] = merged;
    else this.buffer.push(event);
    if (now) this.flush();
    else this.timer ??= setTimeout(() => this.flush(), this.delay);
  }

  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.buffer.length === 0) return;
    const out = this.buffer;
    this.buffer = [];
    this.sink(out);
  }
}

function mergeTool(a: ToolPatch, b: ToolPatch): ToolPatch {
  const out: ToolPatch = { ...a, ...b };
  // b 整个换了输出：a 攒的追加作废；否则两段追加接起来
  if (b.output !== undefined) {
    if (b.append === undefined) delete out.append;
  } else if (a.append !== undefined || b.append !== undefined) {
    out.append = (a.append ?? "") + (b.append ?? "");
  }
  return out;
}

/** 能并就回并好的那条，不能回 undefined */
export function merge(a: ChatEvent, b: ChatEvent): ChatEvent | undefined {
  // 不是同一条消息的不并：并了就分不出两条的边界
  if (a.type === "text" && b.type === "text" && a.msg === b.msg)
    return { ...a, text: a.text + b.text };
  if (a.type === "thought" && b.type === "thought" && a.msg === b.msg)
    return { ...a, text: a.text + b.text };
  if (a.type === "tool" && b.type === "tool" && a.tool.id === b.tool.id)
    return { t: a.t, type: "tool", tool: mergeTool(a.tool, b.tool) };
  return undefined;
}
