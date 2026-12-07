import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { PluginStatus } from "../../contract/plugins/info.ts";
import type { PluginManifest } from "../../contract/plugins/manifest.ts";
import {
  PLUGIN_API_VERSION,
  satisfiesRange,
} from "../../contract/plugins/version.ts";
import type { EventHub } from "../../http/events-hub.ts";
import { forgetPluginFiles } from "../../plugins/files.ts";
import type { GitRunner } from "../../plugins/git.ts";
import {
  type InstalledRecord,
  loadDefaultSettings,
  loadManifest,
  readKept,
  readRecords,
} from "../../plugins/installed.ts";
import type { JsonFile } from "../../store/json-file.ts";
import type { PluginState } from "./state.ts";

/** 后台代码的沙箱进程怎么起、怎么停：由 plugins/electron.ts 交进来，service 不碰 Electron */
export interface PluginHosts {
  /** 起这个插件的沙箱进程；进程没了（崩溃、没响应被关掉）时调 onGone */
  start(id: string, onGone: (reason: string) => void): void;
  stop(id: string): void;
}

export interface PluginServiceDeps {
  /** 插件检出放在哪：用户数据目录下的 plugins/ */
  root: string;
  records: JsonFile;
  git: GitRunner;
  hosts: PluginHosts;
  events: EventHub;
  state: PluginState;
  /**
   * 插件停了、卸载了之后要收的东西：它的推送流、桌面卡片（stopped），
   * 它来源下浏览器自己存的东西（removed，localStorage、IndexedDB）。由入口接进来，service 不碰 Electron
   */
  lifecycle?: { stopped(id: string): void; removed(id: string): void };
  log?: (line: string) => void;
}

interface Loaded {
  record: InstalledRecord;
  raw: unknown;
  manifest?: PluginManifest;
  status: PluginStatus;
  error?: string;
}

interface Staged {
  dir: string;
  raw: unknown;
  manifest: PluginManifest;
  source: string;
  ref?: string;
  commit: string;
  at: number;
}

/** 检查过的插件留多久等主人点头 */
const STAGE_TTL_MS = 10 * 60_000;

/** 对象键顺序不算清单变化，数组顺序和每个字段的 JSON 值都参与比较。 */
function mcpJson(
  entry: PluginManifest["mcp"][number] | undefined,
): string | undefined {
  return JSON.stringify(entry, (_key, value: unknown) => {
    if (value && typeof value === "object" && !Array.isArray(value))
      return Object.fromEntries(
        Object.entries(value).sort(([a], [b]) => a.localeCompare(b)),
      );
    return value;
  });
}

/**
 * 外来插件的安装、更新、开关、卸载（docs/adr-009-外来插件与热安装.md §4）。全程不重启 app：
 * 装好就起沙箱进程，推 plugins.changed，界面上的菜单、组件库、设置当场刷新。
 * 设置值、组件内容、插件自己的数据在 PluginState 里。
 */
export class PluginService {
  private readonly d: PluginServiceDeps;
  private readonly loaded = new Map<string, Loaded>();
  private readonly staged = new Map<string, Staged>();
  /** 卸载时留下了数据的插件，当时是从哪装的：别的来源装上同名插件时，这份数据不交给它 */
  private kept = new Map<string, string>();

  constructor(deps: PluginServiceDeps) {
    this.d = deps;
  }

  private get stagingDir(): string {
    return path.join(this.d.root, ".staging");
  }

  /** 启动时：清掉上次没装完的，读记录，把开着的插件都起起来 */
  startAll(): void {
    fs.rmSync(this.stagingDir, { recursive: true, force: true });
    const raw = this.d.records.read();
    this.kept = readKept(raw);
    for (const record of readRecords(raw)) {
      const loaded = this.load(record);
      this.loaded.set(record.id, loaded);
      if (loaded.manifest) {
        this.d.state.seedSettings(
          record.id,
          loaded.manifest.settings.fields,
          loadDefaultSettings(path.join(this.d.root, record.id)),
        );
      }
    }
    for (const id of this.loaded.keys()) this.boot(id);
    this.changed();
  }

  stopAll(): void {
    for (const id of this.loaded.keys()) this.stopPlugin(id);
  }

  list(): { plugins: unknown[] } {
    return {
      plugins: [...this.loaded.values()].map((p) => ({
        // 清单坏了的插件也要列出来（只有 id 可信），主人才能看到出错原因、把它卸掉
        id: p.record.id,
        manifest: p.raw,
        source: p.record.source,
        ...(p.record.ref ? { ref: p.record.ref } : {}),
        commit: p.record.commit,
        enabled: p.record.enabled,
        status: p.status,
        ...(p.error ? { error: p.error } : {}),
      })),
    };
  }

  /** 任意已装插件的清单（含停用中的，供设置页读宠物联动开关） */
  manifestOf(id: string): PluginManifest | undefined {
    return this.loaded.get(id)?.manifest;
  }

  /** 正在用的插件的清单：协议那边按它发文件、拼 CSP；没装、关着、坏的回 undefined */
  active(
    id: string,
  ): { manifest: PluginManifest; dir: string; commit: string } | undefined {
    const p = this.loaded.get(id);
    if (
      !p?.manifest ||
      !p.record.enabled ||
      p.status === "error" ||
      p.status === "incompatible"
    ) {
      return undefined;
    }
    return {
      manifest: p.manifest,
      dir: path.join(this.d.root, id),
      commit: p.record.commit,
    };
  }

  /** 正在用的全部插件（MCP 登记表按它列插件的工具和服务，adr-016） */
  activeAll(): { id: string; manifest: PluginManifest }[] {
    return [...this.loaded.keys()].flatMap((id) => {
      const a = this.active(id);
      return a ? [{ id, manifest: a.manifest }] : [];
    });
  }

  /** 拉下来检查：清单合格、接口版本对得上才给主人看；还没装 */
  async inspect(source: string, ref: string | undefined): Promise<unknown> {
    this.dropExpired();
    const token = randomBytes(12).toString("base64url");
    const dir = path.join(this.stagingDir, token);
    fs.mkdirSync(this.stagingDir, { recursive: true });
    let commit: string;
    try {
      commit = await this.d.git.clone(source, ref, dir);
    } catch (err) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw new ApiError(ERRORS.pluginGit, {
        detail: err instanceof Error ? err.message.slice(0, 200) : "",
      });
    }
    const { raw, result } = loadManifest(dir);
    if (!result.ok) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw new ApiError(ERRORS.pluginBadManifest, {
        fields: result.errors.join(", ").slice(0, 200),
      });
    }
    const manifest = result.manifest;
    if (!satisfiesRange(manifest.engine, PLUGIN_API_VERSION)) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw new ApiError(ERRORS.pluginIncompatible, {
        need: manifest.engine,
        have: PLUGIN_API_VERSION,
      });
    }
    const existing = this.loaded.get(manifest.id);
    if (existing && existing.record.source !== source) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw new ApiError(ERRORS.pluginExists, { id: manifest.id });
    }
    this.staged.set(token, {
      dir,
      raw,
      manifest,
      source,
      ...(ref ? { ref } : {}),
      commit,
      at: Date.now(),
    });
    const upgrade = existing?.manifest
      ? {
          from: existing.record.commit,
          addedHosts: manifest.permissions.hosts.filter(
            (h) => !existing.manifest?.permissions.hosts.includes(h),
          ),
          addedTools:
            manifest.permissions.tools && !existing.manifest.permissions.tools,
          mcpChanged: [
            ...new Set(
              [...manifest.mcp, ...existing.manifest.mcp].map((e) => e.id),
            ),
          ]
            .filter((id) => {
              const before = existing.manifest?.mcp.find((e) => e.id === id);
              const after = manifest.mcp.find((e) => e.id === id);
              return mcpJson(before) !== mcpJson(after);
            })
            .sort(),
          addedMedia:
            manifest.permissions.media && !existing.manifest.permissions.media,
          addedPet:
            manifest.permissions.pet && !existing.manifest.permissions.pet,
          addedSystemMonitor:
            manifest.permissions.systemMonitor &&
            !existing.manifest.permissions.systemMonitor,
        }
      : undefined;
    return {
      token,
      manifest: raw,
      source,
      ...(ref ? { ref } : {}),
      commit,
      ...(upgrade ? { upgrade } : {}),
    };
  }

  /** 更新：按原来的地址和 tag/分支再拉一次，同样先给主人看 */
  upgrade(id: string): Promise<unknown> {
    const p = this.require(id);
    return this.inspect(p.record.source, p.record.ref);
  }

  /** 主人点头了：换上检查过的那份，起沙箱进程。已经装着的就是更新 */
  install(token: string): unknown {
    this.dropExpired();
    const s = this.staged.get(token);
    if (!s) throw new ApiError(ERRORS.pluginStageGone);
    this.staged.delete(token);
    const id = s.manifest.id;
    const old = this.loaded.get(id);
    // 检查之后、点头之前，可能已经从别处装了同名插件（两个确认页同时开着）：再核对一次来源
    if (old && old.record.source !== s.source) {
      fs.rmSync(s.dir, { recursive: true, force: true });
      throw new ApiError(ERRORS.pluginExists, { id });
    }
    // 卸载时留着的数据属于别的来源：不交给这个新装的
    const keptFrom = this.kept.get(id);
    if (keptFrom !== undefined) {
      this.kept.delete(id);
      if (keptFrom !== s.source) {
        this.d.state.forgetAll(id);
        this.d.lifecycle?.removed(id);
      }
    }
    if (old) this.stopPlugin(id);
    const dest = path.join(this.d.root, id);
    const trash = path.join(this.stagingDir, `${id}-old-${Date.now()}`);
    if (fs.existsSync(dest)) fs.renameSync(dest, trash);
    fs.renameSync(s.dir, dest);
    fs.rmSync(trash, { recursive: true, force: true });
    const record: InstalledRecord = {
      id,
      source: s.source,
      ...(s.ref ? { ref: s.ref } : {}),
      commit: s.commit,
      enabled: old?.record.enabled ?? true,
    };
    const loaded = this.load(record);
    this.loaded.set(id, loaded);
    if (loaded.manifest) {
      this.d.state.seedSettings(
        id,
        loaded.manifest.settings.fields,
        loadDefaultSettings(dest),
      );
    }
    this.d.state.forgetViews(id);
    this.saveRecords();
    this.boot(id);
    this.changed();
    return this.list();
  }

  setEnabled(id: string, enabled: boolean): unknown {
    const p = this.require(id);
    if (p.record.enabled === enabled) return this.list();
    p.record.enabled = enabled;
    if (enabled) {
      Object.assign(p, this.load(p.record));
      this.boot(id);
    } else {
      this.stopPlugin(id);
      this.d.state.forgetViews(id);
      p.status = "disabled";
      delete p.error;
    }
    this.saveRecords();
    this.changed();
    return this.list();
  }

  /** 卸载：停掉、删代码；keepData 为 false 时连设置和数据一起删（product.md 待定第 14 条，Claude 倾向默认删） */
  remove(id: string, keepData: boolean): unknown {
    const removed = this.require(id);
    this.stopPlugin(id);
    this.loaded.delete(id);
    fs.rmSync(path.join(this.d.root, id), { recursive: true, force: true });
    this.d.state.forgetViews(id);
    if (keepData) this.kept.set(id, removed.record.source);
    if (!keepData) {
      this.d.state.forgetAll(id);
      this.d.lifecycle?.removed(id);
    }
    this.saveRecords();
    this.changed();
    return this.list();
  }

  /** 设置项和当前值 */
  settingsOf(id: string): {
    fields: unknown[];
    values: Record<string, unknown>;
  } {
    const m = this.require(id).manifest;
    const fields = m?.settings.fields ?? [];
    return { fields, values: this.d.state.settings(id, fields) };
  }

  updateSettings(id: string, patch: unknown): unknown {
    const m = this.require(id).manifest;
    const values = this.d.state.patchSettings(
      id,
      m?.settings.fields ?? [],
      patch,
    );
    return { fields: m?.settings.fields ?? [], values };
  }

  /** 插件交来一个组件现在的样子：只收清单里声明过的、不是页面组件的 */
  setWidgetView(id: string, widget: string, view: unknown): void {
    const m = this.active(id)?.manifest;
    const entry = m?.widgets.find((w) => w.id === widget);
    if (!entry || entry.page)
      throw new ApiError(ERRORS.invalid, { field: "widget" });
    this.d.state.setView(id, widget, view);
  }

  /** 停掉沙箱进程，关掉它的桌面卡片 */
  private stopPlugin(id: string): void {
    forgetPluginFiles(id);
    this.d.hosts.stop(id);
    this.d.lifecycle?.stopped(id);
  }

  private require(id: string): Loaded {
    const p = this.loaded.get(id);
    if (!p) throw new ApiError(ERRORS.pluginNotFound, { id });
    return p;
  }

  private load(record: InstalledRecord): Loaded {
    const { raw, result } = loadManifest(path.join(this.d.root, record.id));
    if (!result.ok || result.manifest.id !== record.id) {
      return { record, raw, status: "error", error: "err.plugin.badManifest" };
    }
    const manifest = result.manifest;
    if (!satisfiesRange(manifest.engine, PLUGIN_API_VERSION)) {
      return { record, raw, manifest, status: "incompatible" };
    }
    return {
      record,
      raw,
      manifest,
      status: record.enabled
        ? manifest.main
          ? "running"
          : "idle"
        : "disabled",
    };
  }

  private boot(id: string): void {
    const p = this.loaded.get(id);
    if (!p?.manifest?.main || p.status !== "running") return;
    this.d.hosts.start(id, (reason) => {
      if (this.loaded.get(id) === p) this.fail(id, reason);
    });
  }

  /** 插件起不来或跑崩了：停掉、标成出错、撤回它的组件内容。主人可以关了再开，重新起 */
  fail(id: string, reason: string): void {
    const p = this.loaded.get(id);
    if (!p?.record.enabled || p.status === "error") return;
    this.stopPlugin(id);
    p.status = "error";
    p.error = reason.slice(0, 300);
    this.d.state.forgetViews(id);
    this.d.log?.(`plugin ${id} stopped: ${reason}`);
    this.changed();
  }

  private dropExpired(): void {
    const now = Date.now();
    for (const [token, s] of this.staged) {
      if (now - s.at > STAGE_TTL_MS) {
        fs.rmSync(s.dir, { recursive: true, force: true });
        this.staged.delete(token);
      }
    }
  }

  private saveRecords(): void {
    this.d.records.write({
      plugins: [...this.loaded.values()].map((p) => p.record),
      kept: [...this.kept].map(([id, source]) => ({ id, source })),
    });
  }

  private changed(): void {
    this.d.events.publish("plugins.changed", this.list());
  }
}
