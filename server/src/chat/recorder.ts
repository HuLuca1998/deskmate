import {
  type ChatEvent,
  keepTail,
  LIMITS,
  readChatEvent,
  type ToolPatch,
} from "../contract/chat/events.ts";

/**
 * 攒一下再写（adr-017 §4）：流式的正文、思考是很多小块，codex 的命令输出也是一段段来，
 * 一块一推会把推送的环形缓冲（200 条）挤满。这里把相邻的同类小块并起来，每 delay 毫秒交给 sink 一批。
 * 顺序不变：只并紧挨着的。
 *
 * 也是上限的最后一道关：交出去的每一条都过得了 contract 的检查。超长的正文切成几条、工具输出留尾巴，
 * 别的超限的整条丢掉——不然盘上有、界面不认，界面的条数永远比主进程少，之后每来一批都要整份重取。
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
    for (const piece of fit(event)) {
      const last = this.buffer[this.buffer.length - 1];
      const merged = last ? merge(last, piece) : undefined;
      if (merged) this.buffer[this.buffer.length - 1] = merged;
      else this.buffer.push(piece);
    }
    if (now) this.flush();
    else this.timer ??= setTimeout(() => this.flush(), this.delay);
  }

  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.buffer.length === 0) return;
    const out = this.buffer.filter((e) => readChatEvent(e) !== undefined);
    this.buffer = [];
    if (out.length > 0) this.sink(out);
  }
}

/** 一条事件按上限整理：正文、思考太长就切成几条；工具的输出和追加留尾巴 */
function fit(event: ChatEvent): ChatEvent[] {
  if (event.type === "text" || event.type === "thought") {
    if (event.text.length <= LIMITS.text) return [event];
    const out: ChatEvent[] = [];
    for (let i = 0; i < event.text.length; i += LIMITS.text)
      out.push({ ...event, text: event.text.slice(i, i + LIMITS.text) });
    return out;
  }
  if (event.type !== "tool") return [event];
  const { output, append } = event.tool;
  if (
    (output?.length ?? 0) <= LIMITS.output &&
    (append?.length ?? 0) <= LIMITS.output
  )
    return [event];
  return [
    {
      ...event,
      tool: {
        ...event.tool,
        ...(output === undefined
          ? {}
          : { output: keepTail(output, LIMITS.output) }),
        ...(append === undefined
          ? {}
          : { append: keepTail(append, LIMITS.output) }),
      },
    },
  ];
}

function mergeTool(a: ToolPatch, b: ToolPatch): ToolPatch {
  const out: ToolPatch = { ...a, ...b };
  // b 整个换了输出：a 攒的追加作废；否则两段追加接起来
  if (b.output !== undefined) {
    if (b.append === undefined) delete out.append;
  } else if (a.append !== undefined || b.append !== undefined) {
    out.append = keepTail((a.append ?? "") + (b.append ?? ""), LIMITS.output);
  }
  return out;
}

/** 能并就回并好的那条，不能回 undefined */
export function merge(a: ChatEvent, b: ChatEvent): ChatEvent | undefined {
  // 不是同一条消息的不并：并了就分不出两条的边界
  // 并起来超过上限的也不并，各自成条
  if (
    (a.type === "text" || a.type === "thought") &&
    a.type === b.type &&
    a.msg === b.msg &&
    a.text.length + b.text.length <= LIMITS.text
  )
    return { ...a, text: a.text + b.text };
  if (a.type === "tool" && b.type === "tool" && a.tool.id === b.tool.id)
    return { t: a.t, type: "tool", tool: mergeTool(a.tool, b.tool) };
  return undefined;
}
