import { arr, int, isRec } from "../../contract/chat/shape.ts";
import {
  DEFAULT_JOB_SETTINGS,
  EVENT_LINE_MAX,
  type JobEvent,
  type JobSettings,
  readJobEvent,
  readJobSettings,
} from "../../contract/jobs.ts";
import type { JsonFile } from "../../store/json-file.ts";
import { type Job, type Manager, readJobs, readManagers } from "./model.ts";

/**
 * 活单的存盘（adr-036 §12 第一期）：管理者和活单一份，事件一份（带递增的序号，管理者按游标取），设置一份。
 * 事件只留最近的一段；管理者断档太久、游标已经被挤出去的，从留着的第一条接着给，并告诉它漏了。
 */

const KEEP_EVENTS = 4000;

export class JobStore {
  private readonly files: {
    jobs: JsonFile;
    events: JsonFile;
    settings: JsonFile;
  };
  managers: Manager[];
  jobs: Job[];
  private events: JobEvent[];
  private seq: number;
  settings: JobSettings;

  constructor(files: { jobs: JsonFile; events: JsonFile; settings: JsonFile }) {
    this.files = files;
    const raw = files.jobs.read();
    const r = isRec(raw) ? raw : {};
    this.managers = readManagers(r.managers);
    this.jobs = readJobs(r.jobs);
    const ev = files.events.read();
    const e = isRec(ev) ? ev : {};
    this.events = arr(readJobEvent, KEEP_EVENTS)(e.events) ?? [];
    this.seq = Math.max(
      int(e.lastSeq) ?? 0,
      this.events[this.events.length - 1]?.seq ?? 0,
    );
    this.settings = {
      ...DEFAULT_JOB_SETTINGS,
      ...(readJobSettings(files.settings.read()) ?? {}),
    };
  }

  job(id: string): Job | undefined {
    return this.jobs.find((j) => j.id === id);
  }

  bySession(session: string): Job | undefined {
    return this.jobs.find((j) => j.sessions.includes(session));
  }

  manager(id: string): Manager | undefined {
    return this.managers.find((m) => m.id === id);
  }

  managerByToken(token: string): Manager | undefined {
    return this.managers.find((m) => m.token === token);
  }

  saveJobs(): void {
    this.files.jobs.write({ managers: this.managers, jobs: this.jobs });
  }

  saveSettings(next: JobSettings): void {
    this.settings = next;
    this.files.settings.write(next);
  }

  get lastSeq(): number {
    return this.seq;
  }

  /** 记一条事件：先存盘再投（adr-026 §3.4 的做法），回带了序号的那一条 */
  addEvent(e: Omit<JobEvent, "seq" | "at">): JobEvent {
    const one: JobEvent = {
      ...e,
      line: e.line.slice(0, EVENT_LINE_MAX),
      seq: ++this.seq,
      at: Date.now(),
    };
    this.events.push(one);
    if (this.events.length > KEEP_EVENTS)
      this.events.splice(0, this.events.length - KEEP_EVENTS);
    this.files.events.write({ lastSeq: this.seq, events: this.events });
    return one;
  }

  /** 游标之后的事件；gap 是游标早就被挤出去了，中间漏了几条 */
  eventsAfter(
    after: number,
    filter: (e: JobEvent) => boolean,
    limit = 200,
  ): { events: JobEvent[]; gap: number } {
    const first = this.events[0]?.seq ?? this.seq + 1;
    const gap = after + 1 < first ? first - after - 1 : 0;
    const out: JobEvent[] = [];
    for (const e of this.events) {
      if (e.seq <= after || !filter(e)) continue;
      out.push(e);
      if (out.length >= limit) break;
    }
    return { events: out, gap };
  }

  flush(): void {
    this.files.jobs.flush();
    this.files.events.flush();
    this.files.settings.flush();
  }
}
