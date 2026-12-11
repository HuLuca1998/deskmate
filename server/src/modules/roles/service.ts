import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import {
  breakdown,
  type ConfigStats,
  dimsOf,
  ROLE_CODE,
  type Role,
  type RoleCall,
  type RoleStats,
  readCalls,
  readRoles,
  scoreOf,
  statsOf,
} from "../../contract/chat/roles.ts";
import { isRec } from "../../contract/chat/shape.ts";
import {
  AGENT_IDS,
  type AgentId,
  type JobState,
} from "../../contract/chat/views.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { JsonFile } from "../../store/json-file.ts";

/**
 * 子代理的角色和调用记录（adr-026 §3.9）：角色主人在菜单里配，agent 也能现建；每次派出去记一行，
 * 上级打分。调用记录不引用对话：对话删了统计还在。
 */

export interface RoleInput {
  code?: unknown;
  name?: unknown;
  agent?: unknown;
  chosen?: unknown;
  scenes?: unknown;
  intro?: unknown;
}

export interface RolesView {
  roles: Role[];
  stats: Record<string, RoleStats>;
  /** 按「agent + 配置 + 任务类型」切开的统计 */
  configs: ConfigStats[];
  /** 最近的调用，新的在后：主人看每一次、另打分用 */
  calls: RoleCall[];
}

const CALLS_KEPT = 20_000;
const CALLS_SHOWN = 200;

export class RoleService {
  private readonly file: JsonFile;
  private readonly callsFile: JsonFile;
  private readonly events: EventHub;
  private roles: Role[];
  private calls: RoleCall[];

  constructor(file: JsonFile, callsFile: JsonFile, events: EventHub) {
    this.file = file;
    this.callsFile = callsFile;
    this.events = events;
    this.roles = readRoles((file.read() as { roles?: unknown } | null)?.roles);
    this.calls = readCalls(
      (callsFile.read() as { calls?: unknown } | null)?.calls,
    );
  }

  view(): RolesView {
    return {
      roles: this.roles,
      stats: statsOf(this.calls),
      configs: breakdown(this.calls),
      calls: this.calls.slice(-CALLS_SHOWN),
    };
  }

  get(code: string): Role | undefined {
    return this.roles.find((r) => r.code === code);
  }

  /** 新建或改一个角色：代码没给就从名字起一个；改的时候谁建的不变 */
  save(input: RoleInput, by: Role["by"]): Role {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name || name.length > 100)
      throw new ApiError(ERRORS.invalid, { field: "name" });
    const agent = AGENT_IDS.find((a) => a === input.agent);
    if (!agent) throw new ApiError(ERRORS.invalid, { field: "agent" });
    const code =
      input.code === undefined || input.code === ""
        ? this.freeCode(name)
        : input.code;
    if (typeof code !== "string" || !ROLE_CODE.test(code))
      throw new ApiError(ERRORS.invalid, { field: "code" });
    const chosen: Record<string, string> = {};
    if (isRec(input.chosen))
      for (const [k, v] of Object.entries(input.chosen))
        if (typeof v === "string" && k.length <= 200 && v.length <= 500)
          chosen[k] = v;
    const scenes = Array.isArray(input.scenes)
      ? input.scenes
          .filter((s): s is string => typeof s === "string")
          .map((s) => s.trim().slice(0, 300))
          .filter(Boolean)
          .slice(0, 30)
      : [];
    const intro =
      typeof input.intro === "string" ? input.intro.trim().slice(0, 4000) : "";
    const old = this.get(code);
    const now = Date.now();
    const role: Role = {
      code,
      name,
      agent,
      chosen,
      scenes,
      intro,
      by: old?.by ?? by,
      createdAt: old?.createdAt ?? now,
      updatedAt: now,
    };
    this.roles = old
      ? this.roles.map((r) => (r.code === code ? role : r))
      : [...this.roles, role];
    this.changed();
    return role;
  }

  remove(code: string): RolesView {
    if (!this.get(code)) throw new ApiError(ERRORS.invalid, { field: "code" });
    this.roles = this.roles.filter((r) => r.code !== code);
    this.changed();
    return this.view();
  }

  // —— 调用记录（派遣那一层写） ——

  /** 派出去了：记下当时实际用的 agent 和配置 */
  began(c: {
    id: string;
    role: string;
    agent: AgentId;
    chosen: Record<string, string>;
    parent: string;
  }): void {
    this.calls.push({ ...c, startedAt: Date.now() });
    if (this.calls.length > CALLS_KEPT)
      this.calls = this.calls.slice(-CALLS_KEPT);
    this.changed(true);
  }

  /** 交活了（或出错、被停）；之后又被续派、再交活的以最后一次为准 */
  ended(id: string, result: JobState, used?: number): void {
    this.patch(id, (c) => ({
      ...c,
      endedAt: Date.now(),
      result,
      ...(used === undefined ? {} : { used }),
    }));
  }

  /** 上级打分；who 是打分的那个对话，只能给自己派出去的打 */
  rate(
    id: string,
    who: string,
    input: {
      score?: unknown;
      dims?: unknown;
      taskType?: unknown;
      reason?: unknown;
    },
  ): RoleCall | undefined {
    // 按维度打了的：总分没给就取各维度的平均
    const dims = dimsOf(input.dims);
    const given = Object.values(dims ?? {});
    const score =
      scoreOf(input.score) ??
      (given.length > 0
        ? Math.round(given.reduce((a, b) => a + b, 0) / given.length)
        : undefined);
    const c = this.calls.find((x) => x.id === id);
    if (!c || c.parent !== who || score === undefined) return undefined;
    return this.patch(id, (x) => ({
      ...x,
      score,
      ...(dims ? { dims } : {}),
      ...(typeof input.taskType === "string" && input.taskType.trim()
        ? { taskType: input.taskType.trim().slice(0, 100) }
        : {}),
      ...(typeof input.reason === "string" && input.reason.trim()
        ? { reason: input.reason.trim().slice(0, 1000) }
        : {}),
    }));
  }

  /** 主人另打一个分：不盖掉上级打的 */
  ownerRate(id: string, raw: unknown): RolesView {
    const score = scoreOf(raw);
    if (score === undefined)
      throw new ApiError(ERRORS.invalid, { field: "score" });
    if (!this.patch(id, (c) => ({ ...c, ownerScore: score })))
      throw new ApiError(ERRORS.invalid, { field: "id" });
    return this.view();
  }

  /** 某个对话派出去、已经交活但还没打分的 */
  unrated(parent: string): RoleCall[] {
    return this.calls.filter(
      (c) =>
        c.parent === parent && c.endedAt !== undefined && c.score === undefined,
    );
  }

  call(id: string): RoleCall | undefined {
    return this.calls.find((c) => c.id === id);
  }

  list(): RoleCall[] {
    return this.calls;
  }

  flush(): void {
    this.file.flush();
    this.callsFile.flush();
  }

  private patch(
    id: string,
    change: (c: RoleCall) => RoleCall,
  ): RoleCall | undefined {
    const i = this.calls.findIndex((c) => c.id === id);
    const old = this.calls[i];
    if (!old) return undefined;
    const next = change(old);
    this.calls = this.calls.with(i, next);
    this.changed(true);
    return next;
  }

  /** 从名字起一个没人用的代码：中文之类变不成代码的就叫 role-N */
  private freeCode(name: string): string {
    const base =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 32) || "role";
    for (let n = 1; ; n++) {
      const code = n === 1 && base !== "role" ? base : `${base}-${n}`;
      if (!this.get(code)) return code;
    }
  }

  private changed(callsOnly = false): void {
    if (callsOnly) this.callsFile.write({ calls: this.calls });
    else this.file.write({ roles: this.roles });
    this.events.publish("roles.changed", this.view());
  }
}
