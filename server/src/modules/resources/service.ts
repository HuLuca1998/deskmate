import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { record } from "../../contract/chat/shape.ts";
import {
  type ProjectResourceGroup,
  type ResourceItem,
  readResourceIds,
  readResourceItems,
} from "../../contract/resources.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { JsonFile } from "../../store/json-file.ts";

/**
 * 项目资源（adr-032 §4、product.md 第 148 条）：插件经 ctx.resources.provide 报清单，
 * 主人在项目设置里给每个项目勾能用哪些。没勾的，这个项目的对话里看不见。
 *
 * 清单也存盘：插件后台重启、还没报上来时，项目设置照样列得出、勾选不会被当成坏数据清掉。
 * 项目删了不用通知这里：读的时候只认还在的项目，下次存盘顺手丢掉。
 */

interface Stored {
  catalog: Record<string, ResourceItem[]>;
  projects: Record<string, Record<string, string[]>>;
}

export interface ResourceDeps {
  file: JsonFile;
  events: EventHub;
  /** 开着的插件：id 和显示名 */
  plugins(): { id: string; name: string }[];
  /** 现有项目的 id */
  projects(): string[];
}

function readStored(raw: unknown): Stored {
  const r = record(raw);
  const catalog: Stored["catalog"] = {};
  for (const [plugin, items] of Object.entries(record(r?.catalog) ?? {})) {
    const list = readResourceItems(items);
    if (list) catalog[plugin] = list;
  }
  const projects: Stored["projects"] = {};
  for (const [project, byPlugin] of Object.entries(record(r?.projects) ?? {})) {
    const out: Record<string, string[]> = {};
    for (const [plugin, ids] of Object.entries(record(byPlugin) ?? {})) {
      const list = readResourceIds(ids);
      if (list?.length) out[plugin] = list;
    }
    if (Object.keys(out).length) projects[project] = out;
  }
  return { catalog, projects };
}

export class ResourceService {
  private readonly d: ResourceDeps;
  private state: Stored;

  constructor(deps: ResourceDeps) {
    this.d = deps;
    this.state = readStored(deps.file.read());
  }

  /** 插件报上来一整张清单（后台 ctx.resources.provide） */
  provide(plugin: string, raw: unknown): void {
    const items = readResourceItems(raw);
    if (!items) throw new ApiError(ERRORS.invalid, { field: "items" });
    const before = JSON.stringify(this.state.catalog[plugin] ?? []);
    if (before === JSON.stringify(items)) return;
    this.state.catalog[plugin] = items;
    this.persist();
  }

  /** 项目设置：开着的、报过清单的插件，一个插件一组 */
  list(project: string): ProjectResourceGroup[] {
    this.requireProject(project);
    const picked = this.state.projects[project] ?? {};
    return this.d
      .plugins()
      .filter((p) => this.state.catalog[p.id]?.length)
      .map((p) => {
        const items = this.state.catalog[p.id] ?? [];
        const ids = new Set(items.map((i) => i.id));
        return {
          plugin: p.id,
          pluginName: p.name,
          items,
          selected: (picked[p.id] ?? []).filter((id) => ids.has(id)),
        };
      });
  }

  /** 存一个项目在一个插件下勾了哪些；清单里没有的 id 丢掉 */
  save(project: string, plugin: string, raw: unknown): ProjectResourceGroup[] {
    this.requireProject(project);
    const ids = readResourceIds(raw);
    const known = this.state.catalog[plugin];
    if (!ids || !known) throw new ApiError(ERRORS.invalid, { field: "ids" });
    const keep = ids.filter((id) => known.some((i) => i.id === id));
    const byPlugin = { ...(this.state.projects[project] ?? {}) };
    if (keep.length) byPlugin[plugin] = keep;
    else delete byPlugin[plugin];
    if (Object.keys(byPlugin).length) this.state.projects[project] = byPlugin;
    else delete this.state.projects[project];
    this.persist();
    return this.list(project);
  }

  /** 工具调用、开场带入时：这个插件在这个项目里能用的 id */
  allowed(plugin: string, project: string): string[] {
    const ids = new Set((this.state.catalog[plugin] ?? []).map((i) => i.id));
    return (this.state.projects[project]?.[plugin] ?? []).filter((id) =>
      ids.has(id),
    );
  }

  private requireProject(project: string): void {
    if (!this.d.projects().includes(project))
      throw new ApiError(ERRORS.notFound);
  }

  /** 插件卸掉了（不留数据）或换了来源重装：它报过的资源和各项目里对它的勾选都清掉，同名插件不继承 */
  forgetPlugin(plugin: string): void {
    let changed = false;
    if (this.state.catalog[plugin]) {
      delete this.state.catalog[plugin];
      changed = true;
    }
    for (const picks of Object.values(this.state.projects))
      if (picks[plugin]) {
        delete picks[plugin];
        changed = true;
      }
    if (changed) this.persist();
  }

  private persist(): void {
    const alive = new Set(this.d.projects());
    for (const id of Object.keys(this.state.projects))
      if (!alive.has(id)) delete this.state.projects[id];
    this.d.file.write(this.state);
    this.d.events.publish("resources.changed", null);
  }
}
