import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { agentGrowth, type PluginStatus } from "../../contract/plugins/info.ts";
import type { PluginManifest } from "../../contract/plugins/manifest.ts";
import {
  isStrictRange,
  isVersionRange,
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
import { RestartPolicy } from "./restart.ts";
import type { PluginState } from "./state.ts";
import { checkUpdates } from "./updates.ts";

/** 后台代码的沙箱进程怎么起、怎么停：由外壳交进来（shell/plugin-sandbox.ts），service 不碰 Electron */
export interface PluginHosts {
  /** 起这个插件的沙箱进程；进程没了（崩溃、没响应被关掉）时调 onGone */
  start(id: string, onGone: (reason: string) => void): void;
  stop(id: string, opts?: { graceful?: boolean }): Promise<void>;
}

export interface PluginServiceDeps {
  /** 插件检出放在哪：用户数据目录下的 plugins/ */
  root: string;
  records: JsonFile;
  git: GitRunner;
  hosts: Pick<PluginHosts, "start"> & {
    stop(id: string, opts?: { graceful?: boolean }): Promise<void> | void;
  };
  events: EventHub;
  state: PluginState;
  /**
   * 插件停了、卸载了之后要收的东西：它的推送流、桌面卡片（stopped），
   * 它来源下浏览器自己存的东西（removed，localStorage、IndexedDB）。由入口接进来，service 不碰 Electron
   */
  lifecycle?: {
    stopped(id: string): void;
    removed?(id: string): void;
  };
  log?: (line: string) => void;
}

/**
 * 清单写的插件接口范围这一版用不了：先报「对不上」，不报「清单有问题」。
 * 1.x 的清单里有 2.0 去掉的字段（permissions.hosts、media……），按 2.0 校验会判成坏清单，
 * 主人看到「出错」不知道点更新就好（0.4.0 升级时已装的旧插件都是这样）。
 */
function engineMismatch(raw: unknown): string | undefined {
  const engines =
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>).engines
      : undefined;
  const range =
    typeof engines === "object" && engines !== null
      ? (engines as Record<string, unknown>).deskmate
      : undefined;
  return typeof range === "string" &&
    isVersionRange(range) &&
    !satisfiesRange(range, PLUGIN_API_VERSION)
    ? range
    : undefined;
}

interface Loaded {
  record: InstalledRecord;
  raw: unknown;
  manifest?: PluginManifest;
  status: PluginStatus;
  error?: string;
  retryAt?: number;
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
  private readonly policy = new RestartPolicy();
  private readonly retries = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly stopping = new Map<string, Promise<void>>();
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

  async stopAll(): Promise<void> {
    for (const id of this.loaded.keys()) this.clearRetry(id);
    await Promise.all([...this.loaded.keys()].map((id) => this.stopPlugin(id)));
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
        ...(p.retryAt !== undefined ? { retryAt: p.retryAt } : {}),
      })),
    };
  }

  /** 只读安装来源，授权不信插件自己传的地址。 */
  sourceOf(id: string): string | undefined {
    return this.loaded.get(id)?.record.source;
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
  activeAll(): { id: string; manifest: PluginManifest; dir: string }[] {
    return [...this.loaded.keys()].flatMap((id) => {
      const a = this.active(id);
      return a ? [{ id, manifest: a.manifest, dir: a.dir }] : [];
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
    const need = engineMismatch(raw);
    if (need) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw new ApiError(ERRORS.pluginIncompatible, {
        need,
        have: PLUGIN_API_VERSION,
      });
    }
    if (!result.ok) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw new ApiError(ERRORS.pluginBadManifest, {
        fields: result.errors.join(", ").slice(0, 200),
      });
    }
    const manifest = result.manifest;
    if (!isStrictRange(manifest.engine)) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw new ApiError(ERRORS.invalid, { field: "engines.deskmate" });
    }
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
          ...agentGrowth(manifest.permissions, existing.manifest.permissions),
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

  /** 已装插件有没有新版本：只问远端最新提交，不下载（product.md 第 103 条） */
  checkUpdates(): Promise<unknown> {
    const head = this.d.git.head?.bind(this.d.git);
    if (!head) return Promise.resolve([]);
    return checkUpdates(
      [...this.loaded.values()].map((p) => p.record),
      head,
    );
  }

  /** 更新：按原来的地址和 tag/分支再拉一次，同样先给主人看 */
  upgrade(id: string): Promise<unknown> {
    const p = this.require(id);
    return this.inspect(p.record.source, p.record.ref);
  }

  /** 主人点头了：换上检查过的那份，起沙箱进程。已经装着的就是更新 */
  async install(token: string): Promise<unknown> {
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
        this.d.lifecycle?.removed?.(id);
      }
    }
    this.clearRetry(id);
    if (old) await this.stopPlugin(id);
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

  async setEnabled(id: string, enabled: boolean): Promise<unknown> {
    const p = this.require(id);
    this.clearRetry(id);
    if (enabled) this.policy.reset(id);
    if (p.record.enabled === enabled) return this.list();
    if (enabled) {
      p.record.enabled = true;
      Object.assign(p, this.load(p.record));
      this.boot(id);
    } else {
      await this.stopPlugin(id);
      p.record.enabled = false;
      this.d.state.forgetViews(id);
      p.status = "disabled";
      delete p.error;
    }
    this.saveRecords();
    this.changed();
    return this.list();
  }

  /** 手动重启已开启且有后台的插件，同时清空退避历史。 */
  async restart(id: string): Promise<unknown> {
    const p = this.require(id);
    if (!p.record.enabled || !p.manifest?.main)
      throw new ApiError(ERRORS.invalid, { field: "id" });
    this.clearRetry(id);
    this.policy.reset(id);
    await this.stopPlugin(id);
    p.status = "running";
    delete p.error;
    this.boot(id);
    this.changed();
    return this.list();
  }

  /** 卸载：停掉、删代码；keepData 为 false 时连设置和数据一起删（product.md 待定第 14 条，Claude 倾向默认删） */
  async remove(id: string, keepData: boolean): Promise<unknown> {
    const removed = this.require(id);
    this.clearRetry(id);
    await this.stopPlugin(id);
    this.loaded.delete(id);
    fs.rmSync(path.join(this.d.root, id), { recursive: true, force: true });
    this.d.state.forgetViews(id);
    if (keepData) this.kept.set(id, removed.record.source);
    if (!keepData) {
      this.d.state.forgetAll(id);
      this.d.lifecycle?.removed?.(id);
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
  private stopPlugin(id: string, opts?: { graceful?: boolean }): Promise<void> {
    const pending = this.stopping.get(id);
    if (pending) return pending;
    const stopped = (async () => {
      await this.d.hosts.stop(id, opts);
      forgetPluginFiles(id);
      this.d.lifecycle?.stopped(id);
    })();
    this.stopping.set(id, stopped);
    void stopped
      .finally(() => this.stopping.delete(id))
      .catch(() => {
        // 停用错误由调用方处理。
      });
    return stopped;
  }

  private clearRetry(id: string): void {
    clearTimeout(this.retries.get(id));
    this.retries.delete(id);
    const p = this.loaded.get(id);
    if (p) delete p.retryAt;
  }

  private require(id: string): Loaded {
    const p = this.loaded.get(id);
    if (!p) throw new ApiError(ERRORS.pluginNotFound, { id });
    return p;
  }

  private load(record: InstalledRecord): Loaded {
    const { raw, result } = loadManifest(path.join(this.d.root, record.id));
    if (engineMismatch(raw)) return { record, raw, status: "incompatible" };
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
    p.status = "error";
    p.error = reason.slice(0, 300);
    this.d.state.forgetViews(id);
    const stopped = this.stopPlugin(id, { graceful: false });
    this.d.log?.(`plugin ${id} stopped: ${reason}`);
    const delay = this.policy.record(id, Date.now());
    this.clearRetry(id);
    if (delay !== null) {
      p.retryAt = Date.now() + delay;
      const timer = setTimeout(() => {
        this.retries.delete(id);
        void stopped.then(() => {
          if (
            this.loaded.get(id) !== p ||
            !p.record.enabled ||
            p.status !== "error" ||
            p.retryAt === undefined
          )
            return;
          p.status = "running";
          delete p.error;
          delete p.retryAt;
          this.boot(id);
          this.changed();
        });
      }, delay);
      timer.unref();
      this.retries.set(id, timer);
    } else {
      this.d.events.publish("plugins.failed", { id, error: p.error });
    }
    this.changed();
  }

  /** activate 后的异常只记日志，不丢掉插件状态。 */
  reportError(id: string, message: string, phase: unknown): void {
    if (phase === "runtime") this.d.log?.(`[plugin ${id}] runtime: ${message}`);
    else this.fail(id, message);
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
