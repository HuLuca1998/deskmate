import fs from "node:fs";
import path from "node:path";
import { type ChatEvent, readChatEvent } from "../contract/chat/events.ts";
import {
  AGENT_IDS,
  type AgentId,
  type ConfigOption,
  readConfigOption,
  type Usage,
} from "../contract/chat/views.ts";
import { JsonFile } from "../store/json-file.ts";

/**
 * 对话的存盘（adr-017 §4）：元数据一份 index-v1.json，内容每个对话一个追加写的 <id>.jsonl，一行一条事件。
 * dir 为 undefined 时只放内存（自查、测试），不碰主人的存盘。
 */

export interface StoredSession {
  id: string;
  projectId: string;
  agent: AgentId;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** agent 那边的会话 id：进程重开时 resume 用 */
  acpId?: string;
  /** 主人选过的配置项：接上会话后重新设一遍（resume 之后会回默认值，adr-002） */
  chosen: Record<string, string>;
  /** 最后一次知道的配置项：没进程时也能显示 */
  config: ConfigOption[];
  usage?: Usage;
  /** MCP 网关的挂载令牌：进程重开沿用，删对话时撤掉 */
  mount?: string;
}

const ID = /^[a-zA-Z0-9_-]{1,64}$/;

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function readStored(raw: unknown): StoredSession | undefined {
  if (!isRec(raw)) return undefined;
  const { id, projectId, title, createdAt, updatedAt } = raw;
  const agent = AGENT_IDS.find((a) => a === raw.agent);
  if (
    typeof id !== "string" ||
    !ID.test(id) ||
    typeof projectId !== "string" ||
    !agent ||
    typeof title !== "string" ||
    typeof createdAt !== "number" ||
    typeof updatedAt !== "number"
  )
    return undefined;
  const chosen: Record<string, string> = {};
  if (isRec(raw.chosen))
    for (const [k, v] of Object.entries(raw.chosen))
      if (typeof v === "string") chosen[k] = v;
  const config = Array.isArray(raw.config)
    ? raw.config
        .map(readConfigOption)
        .filter((c): c is ConfigOption => c !== undefined)
    : [];
  const out: StoredSession = {
    id,
    projectId,
    agent,
    title: title.slice(0, 1000),
    createdAt,
    updatedAt,
    chosen,
    config,
  };
  if (typeof raw.acpId === "string") out.acpId = raw.acpId;
  if (typeof raw.mount === "string") out.mount = raw.mount;
  if (
    isRec(raw.usage) &&
    typeof raw.usage.used === "number" &&
    typeof raw.usage.size === "number"
  )
    out.usage = { used: raw.usage.used, size: raw.usage.size };
  return out;
}

export class SessionStore {
  private readonly dir: string | undefined;
  private readonly index: JsonFile;
  private readonly sessions = new Map<string, StoredSession>();
  /** 每个对话已存了几条：推送的 from 要它；没读过的第一次用时数一遍 */
  private readonly counts = new Map<string, number>();
  /** 没有目录时事件放这里 */
  private readonly memory = new Map<string, ChatEvent[]>();

  constructor(dir: string | undefined) {
    this.dir = dir;
    this.index = new JsonFile(dir, "index-v1.json");
    const raw = this.index.read();
    if (isRec(raw) && Array.isArray(raw.sessions))
      for (const r of raw.sessions) {
        const s = readStored(r);
        if (s) this.sessions.set(s.id, s);
      }
  }

  static validId(id: unknown): id is string {
    return typeof id === "string" && ID.test(id);
  }

  list(): StoredSession[] {
    return [...this.sessions.values()];
  }

  get(id: string): StoredSession | undefined {
    return this.sessions.get(id);
  }

  put(session: StoredSession): void {
    this.sessions.set(session.id, session);
    this.index.write({ sessions: this.list() });
  }

  remove(id: string): void {
    this.sessions.delete(id);
    this.counts.delete(id);
    this.memory.delete(id);
    this.index.write({ sessions: this.list() });
    if (this.dir) fs.rmSync(this.file(id), { force: true });
  }

  /** 接在后面，回这批第一条的序号 */
  append(id: string, events: ChatEvent[]): number {
    const from = this.count(id);
    if (events.length === 0) return from;
    if (this.dir) {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.appendFileSync(
        this.file(id),
        events.map((e) => `${JSON.stringify(e)}\n`).join(""),
      );
    } else {
      const list = this.memory.get(id) ?? [];
      list.push(...events);
      this.memory.set(id, list);
    }
    this.counts.set(id, from + events.length);
    return from;
  }

  /** 整份读回：坏的行丢掉（写到一半断电留下的半行之类） */
  read(id: string): ChatEvent[] {
    if (!this.dir) return [...(this.memory.get(id) ?? [])];
    let text = "";
    try {
      text = fs.readFileSync(this.file(id), "utf8");
    } catch {
      return [];
    }
    const out: ChatEvent[] = [];
    for (const line of text.split("\n")) {
      if (!line) continue;
      try {
        const e = readChatEvent(JSON.parse(line));
        if (e) out.push(e);
      } catch {
        // 坏的一行：丢掉
      }
    }
    // 序号以读回来认得的条数为准，推送和整份读回才对得上
    this.counts.set(id, out.length);
    return out;
  }

  count(id: string): number {
    const known = this.counts.get(id);
    return known ?? this.read(id).length;
  }

  flush(): void {
    this.index.flush();
  }

  private file(id: string): string {
    return path.join(this.dir ?? "", `${id}.jsonl`);
  }
}
