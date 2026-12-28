import fs from "node:fs";
import path from "node:path";
import { type ChatEvent, readChatEvent } from "../contract/chat/events.ts";
import {
  arr,
  bool,
  dict,
  lit,
  num,
  type Out,
  obj,
  opt,
  str,
} from "../contract/chat/shape.ts";
import {
  AGENT_IDS,
  configOption,
  JOB_STATES,
  MAX_QUEUED,
  queuedSay,
} from "../contract/chat/views.ts";
import { JsonFile } from "../store/json-file.ts";

/**
 * 对话的存盘（adr-017 §4）：元数据一份 index-v1.json，内容每个对话一个追加写的 <id>.jsonl，一行一条事件。
 * 读过一次的对话事件留在内存里，之后的整份读回、序号都不再碰盘（长对话整份读回+检查要十几毫秒）。
 * dir 为 undefined 时只放内存（自查、测试），不碰主人的存盘。
 */

const ID = /^[a-zA-Z0-9_-]{1,64}$/;
const sessionId = (v: unknown) =>
  typeof v === "string" && ID.test(v) ? v : undefined;

/**
 * acpId：agent 那边的会话 id，进程重开时 resume 用；chosen：主人选过的配置项，接上会话后重设一遍（resume 后回默认值，adr-002）；
 * config：最后一次知道的配置项，没进程时也能显示；mount：MCP 网关的挂载令牌，进程重开沿用，删对话时撤掉；
 * archivedAt：归档的时间，没有就是没归档；archivedWith：是跟着哪个上级一起被归档的（恢复那个上级时一起恢复）；
 * parent / role / job：别的 agent 派出来的子对话（adr-026 §3.1）；mark：Deskmate 发给这个对话的通知信封上的随机标记（§3.8）
 */
const stored = obj({
  id: sessionId,
  projectId: str(100),
  agent: lit(AGENT_IDS),
  title: str(1000),
  /** 主人自己起过名：之后 agent 报来的标题不再盖掉它（找茬 C01） */
  named: opt(bool),
  createdAt: num,
  updatedAt: num,
  acpId: opt(str(500)),
  chosen: (v: unknown) => dict(str(500))(v) ?? {},
  config: (v: unknown) => arr(configOption, 100)(v) ?? [],
  usage: opt(obj({ used: num, size: num })),
  mount: opt(str(500)),
  archivedAt: opt(num),
  archivedWith: opt(sessionId),
  parent: opt(sessionId),
  role: opt(str(200)),
  job: opt(lit(JOB_STATES)),
  step: opt(str(300)),
  /**
   * 自己的工作区：在哪、哪个分支；没有就在项目目录里干。
   * 下级的从上级的 HEAD 开（adr-026 §3.3），主对话的从基础分支开（adr-031 §4），base 记从哪个基础分支开的
   */
  cwd: opt(str(4000)),
  branch: opt(str(200)),
  base: opt(str(200)),
  mark: opt(str(64)),
  /** 外部管理者派来的活单的对话（adr-036）：值是管理者的编号 */
  manager: opt(str(64)),
  /** 是哪张活单的对话（adr-036）：建会话那一刻就定了，起进程时凭它取这张活单自己的系统提示词 */
  jobId: opt(str(64)),
  /** 主人排着的话和它们是不是被按住了（product.md 第 157 条，modules/sessions/owner-queue.ts） */
  queued: opt(arr(queuedSay, MAX_QUEUED)),
  queueHeld: opt(bool),
});
export type StoredSession = Out<typeof stored>;

/** 对话全文在内存里留多少：最近用过的这么多个，合计不超过这么多字（先到哪个算哪个） */
const KEEP = { sessions: 24, chars: 48 * 1024 * 1024 };

export class SessionStore {
  private readonly dir: string | undefined;
  private made = false;
  private readonly index: JsonFile;
  private readonly sessions = new Map<string, StoredSession>();
  /**
   * 读过的对话的全部事件（没有目录时这里就是全部，不淘汰）。有目录时只留最近用过的几份：
   * 以前读过就永远留着，主人翻一遍历史、开一次任务面板，几十上百个对话的全文就常驻了（adr-035 的内存预算守不住）。
   * Map 的顺序就是新旧：用到的挪到最后，从最前面淘汰。
   */
  private readonly cache = new Map<string, ChatEvent[]>();
  /** 每个对话有几条事件：淘汰之后接着追加不用把全文读回来 */
  private readonly counts = new Map<string, number>();
  /** 缓存着的每份大约占多少字 */
  private readonly sizes = new Map<string, number>();
  private readonly keep: { sessions: number; chars: number };
  /** 文件最后一行没写完（没有结尾的换行）的对话 */
  private readonly ragged = new Set<string>();

  constructor(
    dir: string | undefined,
    keep: { sessions: number; chars: number } = KEEP,
  ) {
    this.dir = dir;
    this.keep = keep;
    this.index = new JsonFile(dir, "index-v1.json");
    const raw = this.index.read() as { sessions?: unknown } | null;
    for (const s of arr(stored)(raw?.sessions) ?? [])
      this.sessions.set(s.id, s);
  }

  static validId(id: unknown): id is string {
    return sessionId(id) !== undefined;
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
    this.cache.delete(id);
    this.counts.delete(id);
    this.sizes.delete(id);
    this.index.write({ sessions: this.list() });
    if (this.dir) fs.rmSync(this.file(id), { force: true });
  }

  /** 接在后面，回这批第一条的序号 */
  append(id: string, events: ChatEvent[]): number {
    const from = this.count(id);
    if (events.length === 0) return from;
    const text = events.map((e) => `${JSON.stringify(e)}\n`).join("");
    if (this.dir) {
      // 目录只建一次：流式时一秒追加十来次，不必每次都问一遍文件系统
      if (!this.made) {
        fs.mkdirSync(this.dir, { recursive: true });
        this.made = true;
      }
      // 上次写到一半断电留下的半行：先补一个换行，不然这次的第一条会接在它后面一起坏掉
      const lead = this.ragged.delete(id) ? "\n" : "";
      fs.appendFileSync(this.file(id), lead + text);
    }
    this.counts.set(id, from + events.length);
    // 这份已经淘汰了的不为了追加读回来
    const list = this.dir ? this.cache.get(id) : this.read(id);
    if (list) {
      list.push(...events);
      this.sizes.set(id, (this.sizes.get(id) ?? 0) + text.length);
      this.touch(id, list);
    }
    return from;
  }

  /** 全部事件（缓存的那一份，调用方别改）。第一次从盘上读：坏的行丢掉（写到一半断电留下的半行之类），序号以认得的条数为准 */
  read(id: string): ChatEvent[] {
    const hit = this.cache.get(id);
    if (hit) {
      this.touch(id, hit);
      return hit;
    }
    const out: ChatEvent[] = [];
    let text = "";
    try {
      text = this.dir ? fs.readFileSync(this.file(id), "utf8") : "";
    } catch {
      // 还没有文件
    }
    for (const line of text.split("\n")) {
      try {
        const e = line ? readChatEvent(JSON.parse(line)) : undefined;
        if (e) out.push(e);
      } catch {
        // 坏的一行：丢掉
      }
    }
    if (text && !text.endsWith("\n")) this.ragged.add(id);
    this.counts.set(id, out.length);
    this.sizes.set(id, text.length);
    this.touch(id, out);
    return out;
  }

  count(id: string): number {
    return this.counts.get(id) ?? this.read(id).length;
  }

  /** 这份还在内存里吗（测试看淘汰用） */
  cached(id: string): boolean {
    return this.cache.has(id);
  }

  /** 标成刚用过，再把最久没用的淘汰到限额以内（刚用的这份总是留着） */
  private touch(id: string, list: ChatEvent[]): void {
    this.cache.delete(id);
    this.cache.set(id, list);
    if (!this.dir) return;
    let chars = 0;
    for (const n of this.sizes.values()) chars += n;
    for (const old of this.cache.keys()) {
      if (old === id) break;
      if (this.cache.size <= this.keep.sessions && chars <= this.keep.chars)
        break;
      chars -= this.sizes.get(old) ?? 0;
      this.cache.delete(old);
      this.sizes.delete(old);
    }
  }

  flush(): void {
    this.index.flush();
  }

  private file(id: string): string {
    return path.join(this.dir ?? "", `${id}.jsonl`);
  }
}
