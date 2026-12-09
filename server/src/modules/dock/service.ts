import { readSavedDock } from "../../contract/checks.ts";
import {
  EMPTY_WORKBENCH,
  readSessionId,
  readWorkbenchState,
  type WorkbenchState,
} from "../../contract/workbench.ts";
import type { JsonFile } from "../../store/json-file.ts";

/** 留多少个对话的工作台版面：超了挤掉最久没存过的（adr-023 §3.3） */
export const WORKBENCH_KEEP = 200;

interface Kept {
  at: number;
  state: WorkbenchState;
}

/**
 * 版面：存、取。整个窗口的 dockview 一份（只查外形，细节由界面交给 dockview 读）；
 * 每个对话自己的工作台各一份（adr-023），按对话 id 分。
 */
export class DockService {
  private readonly file: JsonFile;
  private readonly workbenchFile: JsonFile | undefined;
  private readonly now: () => number;
  private workbenches: Map<string, Kept> | undefined;

  constructor(file: JsonFile, workbenchFile?: JsonFile, now = Date.now) {
    this.file = file;
    this.workbenchFile = workbenchFile;
    this.now = now;
  }

  get(): Record<string, unknown> | null {
    return readSavedDock(this.file.read());
  }

  /** 外形不对回 false，由接口层回 40001 */
  save(raw: unknown): boolean {
    const layout = readSavedDock(raw);
    if (!layout) return false;
    this.file.write(layout);
    return true;
  }

  /** 没存过的对话：只有对话、没记过位置 */
  getWorkbench(session: string): WorkbenchState {
    return this.kept().get(session)?.state ?? EMPTY_WORKBENCH;
  }

  /** 对话 id 不对回 false；版面读不了的部分丢掉，记过的位置照存 */
  saveWorkbench(session: unknown, raw: unknown): boolean {
    const id = readSessionId(session);
    if (!id) return false;
    const kept = this.kept();
    const state = readWorkbenchState(raw);
    // 回到「只有对话、什么都没记」：不占位置
    if (!state.layout && Object.keys(state.slots).length === 0) kept.delete(id);
    else kept.set(id, { at: this.now(), state });
    if (kept.size > WORKBENCH_KEEP) {
      const oldest = [...kept].sort((a, b) => a[1].at - b[1].at);
      for (const [key] of oldest.slice(0, kept.size - WORKBENCH_KEEP))
        kept.delete(key);
    }
    this.workbenchFile?.write({ v: 1, sessions: Object.fromEntries(kept) });
    return true;
  }

  /** 存盘读回来逐项查（硬规矩 4）：读一次就留在内存里 */
  private kept(): Map<string, Kept> {
    if (this.workbenches) return this.workbenches;
    const out = new Map<string, Kept>();
    const raw = this.workbenchFile?.read() as
      | { v?: unknown; sessions?: unknown }
      | null
      | undefined;
    const sessions =
      raw && raw.v === 1 && typeof raw.sessions === "object" && raw.sessions
        ? (raw.sessions as Record<string, unknown>)
        : {};
    for (const [key, value] of Object.entries(sessions)) {
      const id = readSessionId(key);
      const v = value as { at?: unknown; state?: unknown } | null;
      if (!id || !v || typeof v !== "object") continue;
      const at = typeof v.at === "number" && Number.isFinite(v.at) ? v.at : 0;
      out.set(id, { at, state: readWorkbenchState(v.state) });
    }
    this.workbenches = out;
    return out;
  }
}
