import {
  chosenFrom,
  mergeObserved,
  validDefaults,
} from "../../chat/catalog.ts";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import {
  type AgentCatalog,
  type AgentSettings,
  modelOptionOf,
  readAgentCatalog,
  type SetAgentDefault,
} from "../../contract/chat/agents.ts";
import { dict, isRec, str } from "../../contract/chat/shape.ts";
import {
  AGENT_IDS,
  type AgentId,
  type ConfigOption,
} from "../../contract/chat/views.ts";

/**
 * 每个 agent 的设置（adr-019，product.md 第 93 条）：模型表的缓存（cache/，丢了能重拉）、
 * 新对话的默认值（config/）。拉模型表在后台跑，同一家同时只拉一次；拉完、改完推 agents.changed。
 * 不认识哪一家：名字、怎么起、图标都由调用方给。
 */

interface Store {
  read(): unknown;
  write(value: unknown): void;
  flush?(): void;
}

export interface AgentSettingsDeps {
  /** cache/agent-catalogs-v1.json */
  catalogs: Store;
  /** config/agent-defaults-v1.json */
  defaults: Store;
  events: { publish(type: "agents.changed", payload: unknown): unknown };
  name(agent: AgentId): string;
  installed(agent: AgentId): Promise<boolean>;
  icon(agent: AgentId): string | undefined;
  /** 起 agent 拉一次模型表（chat/catalog.ts 的 probeCatalog） */
  probe(agent: AgentId): Promise<AgentCatalog>;
}

const ERROR_MAX = 2000;

/** 读回来逐项检查，坏的那家丢掉（硬规矩 4） */
function readPerAgent<T>(
  raw: unknown,
  read: (v: unknown) => T | undefined,
): Map<AgentId, T> {
  const out = new Map<AgentId, T>();
  if (!isRec(raw)) return out;
  for (const id of AGENT_IDS) {
    const got = read(raw[id]);
    if (got !== undefined) out.set(id, got);
  }
  return out;
}

export class AgentSettingsService {
  private readonly d: AgentSettingsDeps;
  private readonly catalogs: Map<AgentId, AgentCatalog>;
  private readonly defaults: Map<AgentId, Record<string, string>>;
  private readonly running = new Map<AgentId, Promise<void>>();
  private readonly errors = new Map<AgentId, string>();
  /** 这次启动里自动拉过的（没缓存时打开设置页才自动拉，失败了不反复拉） */
  private readonly tried = new Set<AgentId>();

  constructor(deps: AgentSettingsDeps) {
    this.d = deps;
    this.catalogs = readPerAgent(deps.catalogs.read(), readAgentCatalog);
    this.defaults = readPerAgent(deps.defaults.read(), dict(str(500), 100));
  }

  /** 设置页要的全部；装了却还没缓存的，这时在后台开始拉 */
  async list(): Promise<AgentSettings[]> {
    const out = await Promise.all(AGENT_IDS.map((id) => this.view(id)));
    for (const v of out)
      if (v.installed && !v.catalog && !this.tried.has(v.id)) {
        this.tried.add(v.id);
        this.start(v.id);
      }
    return out.map((v) => ({ ...v, refreshing: this.running.has(v.id) }));
  }

  /** 主人点刷新：后台重拉，马上回 */
  async refresh(agent: AgentId): Promise<AgentSettings[]> {
    this.start(agent);
    return this.list();
  }

  /** 拉一次模型表；已经在拉就等那一次 */
  start(agent: AgentId): Promise<void> {
    const have = this.running.get(agent);
    if (have) return have;
    const job = this.d
      .probe(agent)
      .then((cat) => {
        // 窗口是对话里一点点见来的，重拉模型表时留着
        const windows = this.catalogs.get(agent)?.windows;
        this.catalogs.set(agent, windows ? { ...cat, windows } : cat);
        this.errors.delete(agent);
        this.saveCatalogs();
        // 模型表变了，对不上的默认值去掉
        const defs = this.defaults.get(agent);
        if (defs) this.setDefaults(agent, validDefaults(cat, defs));
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        this.errors.set(agent, msg.slice(0, ERROR_MAX));
        console.warn(`agent catalog ${agent} failed: ${msg}`);
      })
      .finally(() => {
        this.running.delete(agent);
        this.changed();
      });
    this.running.set(agent, job);
    this.changed();
    return job;
  }

  /** 设一项默认值（value 为 null 是清掉）；要先有模型表，值得对得上 */
  async setDefault(p: SetAgentDefault): Promise<AgentSettings[]> {
    const cat = this.catalogs.get(p.agent);
    if (!cat) throw new ApiError(ERRORS.agentNoCatalog, { agent: p.agent });
    const next = { ...(this.defaults.get(p.agent) ?? {}) };
    if (p.value === null) delete next[p.id];
    else next[p.id] = p.value;
    const valid = validDefaults(cat, next);
    if (p.value !== null && valid[p.id] !== p.value)
      throw new ApiError(ERRORS.invalid, { field: "value" });
    this.setDefaults(p.agent, valid);
    this.changed();
    return this.list();
  }

  /** 这家的模型表；还没拉过回 undefined */
  catalogOf(agent: AgentId): AgentCatalog | undefined {
    return this.catalogs.get(agent);
  }

  /** 新建对话时：这家的默认值，排好先后（模型、思考等级、别的） */
  chosenFor(agent: AgentId): Record<string, string> {
    return chosenFrom(this.catalogs.get(agent), this.defaults.get(agent) ?? {});
  }

  /**
   * 对话里 agent 回了配置项：并进缓存（没缓存不建）；握手看到的版本和缓存的不同，说明 agent 升级了，重拉。
   */
  observe(
    agent: AgentId,
    config: readonly ConfigOption[],
    version?: string,
  ): void {
    const cat = this.catalogs.get(agent);
    if (!cat) return;
    if (version && cat.version && version !== cat.version) {
      this.start(agent);
      return;
    }
    const merged = mergeObserved(cat, config);
    if (JSON.stringify(merged) === JSON.stringify(cat)) return;
    this.catalogs.set(agent, merged);
    this.saveCatalogs();
    this.changed();
  }

  /** 对话里 agent 报了窗口大小：记到它眼下用的模型名下，新的盖掉旧的（没缓存不建） */
  observeWindow(
    agent: AgentId,
    config: readonly ConfigOption[],
    size: number,
  ): void {
    const cat = this.catalogs.get(agent);
    const model = modelOptionOf(config)?.value;
    if (!cat || !model || size <= 0 || cat.windows?.[model] === size) return;
    this.catalogs.set(agent, {
      ...cat,
      windows: { ...cat.windows, [model]: size },
    });
    this.saveCatalogs();
    this.changed();
  }

  /** 有缓存才重拉（比如改了 Codex 的配置）：没缓存说明主人还没打开过设置页，不平白起进程 */
  refreshIfCached(agent: AgentId): void {
    if (this.catalogs.has(agent)) this.start(agent);
  }

  /** 退出前把攒着没写的写掉 */
  flush(): void {
    this.d.catalogs.flush?.();
    this.d.defaults.flush?.();
  }

  private async view(id: AgentId): Promise<AgentSettings> {
    const v: AgentSettings = {
      id,
      name: this.d.name(id),
      installed: await this.d.installed(id),
      defaults: this.defaults.get(id) ?? {},
      refreshing: this.running.has(id),
    };
    const cat = this.catalogs.get(id);
    if (cat) v.catalog = cat;
    if (cat?.version) v.version = cat.version;
    const icon = this.d.icon(id);
    if (icon) v.icon = icon;
    const err = this.errors.get(id);
    if (err) v.error = err;
    return v;
  }

  private setDefaults(agent: AgentId, values: Record<string, string>): void {
    if (Object.keys(values).length === 0) this.defaults.delete(agent);
    else this.defaults.set(agent, values);
    this.d.defaults.write(Object.fromEntries(this.defaults));
  }

  private saveCatalogs(): void {
    this.d.catalogs.write(Object.fromEntries(this.catalogs));
  }

  private changed(): void {
    this.d.events.publish("agents.changed", null);
  }
}
