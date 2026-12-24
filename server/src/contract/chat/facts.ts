import type { AskContent, ChatEvent } from "./events.ts";

/**
 * 对话里发生的事，摘要给插件的视图页面（插件接口 3.2，adr-037 §7）：流程图的骨架从这里来。
 * 对话事件只追加，所以这也是一串只追加的：一条事件最多出一条，页面带着「看到第几条」来取新增的。
 * 不带命令输出、文件内容和 agent 的正文。
 */

export type Fact = { t: number; session: string } /** 主人说了一句 */ & (
  | { kind: "said"; title: string }
  /** 计划：每次是整张 */
  | {
      kind: "plan";
      entries: {
        title: string;
        state: "pending" | "in_progress" | "completed";
      }[];
    }
  /** 一次工具调用的开始或变化：同一个 id 后来的盖前面的 */
  | {
      kind: "tool";
      id: string;
      title?: string;
      state?: "pending" | "in_progress" | "completed" | "failed";
      paths?: string[];
    }
  /** 停下来等主人 */
  | { kind: "asked"; id: string; title: string; form?: true }
  /** choice：主人选的那一项的名字（表单没有） */
  | {
      kind: "answered";
      id: string;
      state: "answered" | "expired" | "cancelled" | "pending";
      choice?: string;
    }
  /** 一轮开始、结束；stop 是停止原因，end_turn 是正常 */
  | { kind: "started" }
  | { kind: "stopped"; stop: string }
);

/** 一条线：视图所在的对话，和它派出去的每一路 */
export interface FactLane {
  session: string;
  /** 上级；视图所在的那条没有 */
  parent?: string;
  title: string;
  agent: string;
  role?: string;
  /** 在自己的工作区里干时的目录（adr-031）；在项目目录里就没有 */
  cwd?: string;
  startedAt: number;
  /** 这一路活的结果；还在做是 working，视图所在的那条没有 */
  job?: "working" | "done" | "failed" | "exhausted" | "stopped";
  /** 不在做了的：最后一轮什么时候停的 */
  endedAt?: number;
}

export interface ChatFacts {
  /** 这次服务起来的编号：变了说明序号对不上了，要整份重取 */
  epoch: string;
  lanes: FactLane[];
  facts: Fact[];
  /** 每条线看到第几条事件，下次带回来 */
  cursor: Record<string, number>;
  /** facts 是整份，不是新增的 */
  full: boolean;
}

const MAX_TITLE = 120;
const MAX_PATHS = 8;
const MAX_PLAN = 60;

const short = (s: string) => {
  const line = s.trim().replace(/\s+/g, " ");
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1)}…` : line;
};

const askTitle = (ask: AskContent) =>
  short(ask.kind === "permission" ? ask.title : ask.message);

/** events 里从 from 起的，各出至多一条 */
export function factsOf(
  session: string,
  events: readonly ChatEvent[],
  from = 0,
): Fact[] {
  const out: Fact[] = [];
  for (let i = from; i < events.length; i++) {
    const e = events[i];
    if (!e) continue;
    const at = { t: e.t, session };
    if (e.type === "user")
      out.push({ ...at, kind: "said", title: short(e.text) });
    else if (e.type === "plan")
      out.push({
        ...at,
        kind: "plan",
        entries: e.entries
          .slice(0, MAX_PLAN)
          .map((p) => ({ title: short(p.content), state: p.status })),
      });
    else if (e.type === "tool") {
      const { id, title, mcp, status, paths } = e.tool;
      const name = mcp ? mcp.tool : title;
      // 只是接着吐输出的那些更新没有新事
      if (name === undefined && !status && !paths) continue;
      out.push({
        ...at,
        kind: "tool",
        id,
        ...(name === undefined ? {} : { title: short(name) }),
        ...(status ? { state: status } : {}),
        ...(paths ? { paths: paths.slice(0, MAX_PATHS) } : {}),
      });
    } else if (e.type === "ask")
      out.push({
        ...at,
        kind: "asked",
        id: e.id,
        title: askTitle(e.ask),
        ...(e.ask.kind === "form" ? { form: true as const } : {}),
      });
    else if (e.type === "answer") {
      const choice = chosen(events, i);
      out.push({
        ...at,
        kind: "answered",
        id: e.id,
        state: e.state,
        ...(choice ? { choice } : {}),
      });
    } else if (e.type === "turnStart") out.push({ ...at, kind: "started" });
    else if (e.type === "turnEnd")
      out.push({ ...at, kind: "stopped", stop: e.stop });
  }
  return out;
}

/** 第 i 条是答复：往前找它答的那张卡，回选中那一项的名字 */
function chosen(events: readonly ChatEvent[], i: number): string | undefined {
  const e = events[i];
  if (e?.type !== "answer" || e.answer?.kind !== "permission") return undefined;
  const { optionId } = e.answer;
  for (let k = i - 1; k >= 0; k--) {
    const ask = events[k];
    if (ask?.type !== "ask" || ask.id !== e.id) continue;
    return ask.ask.kind === "permission"
      ? ask.ask.options.find((o) => o.id === optionId)?.name
      : undefined;
  }
  return undefined;
}

/** 页面带来的 cursor：当 unknown 查，坏的当没带 */
export function readCursor(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw))
    if (typeof v === "number" && Number.isInteger(v) && v >= 0) out[k] = v;
  return out;
}
