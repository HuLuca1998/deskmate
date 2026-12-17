import fs from "node:fs";
import path from "node:path";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import {
  WIDGET_VIEW_MAX_BYTES,
  widgetIdOf,
} from "../../contract/plugins/info.ts";
import { PLUGIN_ID } from "../../contract/plugins/manifest.ts";
import {
  patchSettingsValues,
  readSettingsValues,
  type SettingsField,
  type SettingsValue,
} from "../../contract/plugins/settings-fields.ts";
import type { EventHub } from "../../http/events-hub.ts";
import { JsonFile } from "../../store/json-file.ts";
import { PLAIN_VAULT, type Vault } from "../mcp/secrets.ts";
import { KeyStore } from "./key-store.ts";
import { PluginSecrets } from "./secrets.ts";

/** 一个插件自己的持久数据最多多大（ctx.data，不可丢业务数据） */
export const PLUGIN_DATA_MAX_BYTES = 1024 * 1024;
/**
 * 清单 permissions.dataQuota 申请到的 ctx.data 上限（adr-027 §9.2）。
 * 2026-12-10 实测：10 MB 的整份序列化约 7 毫秒，写盘是合批的异步写，16 MB 以内不用分片。
 */
export const dataQuotaBytes = (mb: number | undefined): number =>
  (mb ?? 1) * PLUGIN_DATA_MAX_BYTES;
/** 一个插件独立隔离的缓存最多多大（ctx.cache，如歌词缓存、查询结果缓存，可随时清空） */
export const PLUGIN_CACHE_MAX_BYTES = 16 * 1024 * 1024;

/** 推给插件自己的事件（经它来源下的 __api 推送流，不进主人那条推送流） */
export type PluginEvent =
  | { type: "settings.changed"; values: Record<string, SettingsValue> }
  | { type: "cache.cleared" }
  | { type: "data.changed" | "cache.changed"; key: string | null };

/** 插件按 id 分目录存盘的位置；不给目录时只放内存（自查与单测用） */
export interface PluginStorageDirs {
  /** 每个插件配置与业务数据根目录：~/.deskmate/plugins/state/ */
  stateDir?: string;
  /** 每个插件隔离缓存根目录：~/.deskmate/cache/plugins/ */
  cacheDir?: string;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function safeId(id: string): string {
  if (!PLUGIN_ID.test(id))
    throw new ApiError(ERRORS.invalid, { field: "pluginId" });
  return id;
}

/**
 * 插件的三层隔离存储（docs/adr-014-专属数据目录与缓存隔离.md）：
 * - 配置：plugins/state/<id>/setting.json（安装时按仓库默认 setting.json + 清单字段落盘）
 * - 持久业务数据：plugins/state/<id>/data.json（ctx.data，清理缓存不动它）
 * - 可清理缓存：cache/plugins/<id>/cache.json（ctx.cache，按插件隔离、支持一键清空）
 * - 组件当前视图：只在内存里，插件起来后重新交
 */
export class PluginState {
  private readonly dirs: PluginStorageDirs;
  private readonly events: EventHub;
  private readonly views = new Map<string, Record<string, unknown>>();
  private readonly listeners = new Map<string, Set<(e: PluginEvent) => void>>();
  private readonly everyone = new Set<(id: string, e: PluginEvent) => void>();
  private readonly settingFiles = new Map<string, JsonFile>();
  private readonly settingsMem = new Map<string, Record<string, unknown>>();
  private readonly dataStore: KeyStore;
  private readonly cacheStore: KeyStore;
  /** ctx.secrets（插件接口 2.3）：加密存在状态目录里，跟着「不留数据」的卸载一起删 */
  readonly secrets: PluginSecrets;

  constructor(dirs: PluginStorageDirs, events: EventHub, vault?: Vault) {
    this.dirs = dirs;
    this.events = events;
    this.secrets = new PluginSecrets(dirs.stateDir, vault ?? PLAIN_VAULT);
    const under = (root: string | undefined) => (id: string) =>
      root ? path.join(root, safeId(id)) : undefined;
    this.dataStore = new KeyStore({
      dirOf: under(dirs.stateDir),
      file: "data.json",
      key: /^[A-Za-z0-9_.-]{1,64}$/,
      maxBytes: PLUGIN_DATA_MAX_BYTES,
      field: "data",
    });
    this.cacheStore = new KeyStore({
      dirOf: under(dirs.cacheDir),
      file: "cache.json",
      key: /^[A-Za-z0-9_.:-]{1,128}$/,
      maxBytes: PLUGIN_CACHE_MAX_BYTES,
      field: "cache",
    });
  }

  private settingFile(id: string): JsonFile {
    let f = this.settingFiles.get(id);
    if (!f) {
      f = new JsonFile(
        this.dirs.stateDir
          ? path.join(this.dirs.stateDir, safeId(id))
          : undefined,
        "setting.json",
      );
      this.settingFiles.set(id, f);
    }
    return f;
  }

  private settingFilePath(id: string): string | undefined {
    return this.dirs.stateDir
      ? path.join(this.dirs.stateDir, safeId(id), "setting.json")
      : undefined;
  }

  private readRawSettings(id: string): Record<string, unknown> {
    let cur = this.settingsMem.get(id);
    if (!cur) {
      cur = record(this.settingFile(id).read()) ?? {};
      this.settingsMem.set(id, cur);
    }
    return cur;
  }

  settings(
    id: string,
    fields: readonly SettingsField[],
  ): Record<string, SettingsValue> {
    return readSettingsValues(fields, this.readRawSettings(id));
  }

  /**
   * 安装或启动时初始化插件的 setting.json（docs/adr-014 §2.3）：
   * - 新装（尚无 setting.json）：用仓库默认 setting.json + 清单字段默认值校验合并，立即落盘；
   * - 升级或保留数据重装（已有 setting.json）：保留用户已改过的合法值，仅为新增字段补上默认值。
   */
  seedSettings(
    id: string,
    fields: readonly SettingsField[],
    repoDefaults: Record<string, unknown> | undefined,
  ): Record<string, SettingsValue> {
    const baseDefaults = readSettingsValues(fields, repoDefaults);
    const filePath = this.settingFilePath(id);
    const existsOnDisk = filePath ? fs.existsSync(filePath) : false;
    const existingRaw = this.settingsMem.has(id)
      ? this.settingsMem.get(id)
      : existsOnDisk
        ? record(this.settingFile(id).read())
        : undefined;

    // 合并：已有合法值盖住默认值，坏键/旧键丢掉，新字段用仓库 setting.json / 清单默认值补齐
    const merged: Record<string, SettingsValue> = { ...baseDefaults };
    if (existingRaw) {
      for (const f of fields) {
        const defVal = baseDefaults[f.key];
        if (f.key in existingRaw && defVal !== undefined) {
          const single = patchSettingsValues(
            [f],
            { [f.key]: defVal },
            { [f.key]: existingRaw[f.key] },
          );
          if (!("badKey" in single)) {
            const nextVal = single.values[f.key];
            if (nextVal !== undefined) merged[f.key] = nextVal;
          }
        }
      }
    }

    this.settingsMem.set(id, merged);
    const needWrite =
      !existsOnDisk ||
      !existingRaw ||
      JSON.stringify(existingRaw) !== JSON.stringify(merged);
    if (needWrite) {
      const file = this.settingFile(id);
      file.write(merged);
      file.flush();
    }
    return merged;
  }

  patchSettings(
    id: string,
    fields: readonly SettingsField[],
    patch: unknown,
  ): Record<string, SettingsValue> {
    const got = patchSettingsValues(fields, this.settings(id, fields), patch);
    if ("badKey" in got)
      throw new ApiError(ERRORS.invalid, { field: got.badKey || "values" });
    this.settingsMem.set(id, got.values);
    this.settingFile(id).write(got.values);
    this.events.publish("plugins.settingsChanged", { id, values: got.values });
    this.emit(id, { type: "settings.changed", values: got.values });
    return got.values;
  }

  /** 插件持久业务数据（ctx.data）：整份取、整份存、按键改（value 为 null 是删掉这个键） */
  data(id: string): Record<string, unknown> {
    return this.dataStore.get(id);
  }

  /**
   * 只改一个键（插件接口 1.1）：后台和几个页面同时存各自的东西时，整份存会互相盖掉；
   * 按键改，每次只动自己那一个键
   */
  patchData(id: string, key: string, value: unknown, maxBytes?: number): void {
    this.dataStore.patch(id, key, value, maxBytes);
    this.emit(id, { type: "data.changed", key });
  }

  saveData(id: string, value: unknown, maxBytes?: number): void {
    this.dataStore.save(id, value, maxBytes);
    this.emit(id, { type: "data.changed", key: null });
  }

  /** 插件独立隔离缓存（ctx.cache，接口 1.3）：整份取、按键读写、一键清空 */
  cache(id: string): Record<string, unknown> {
    return this.cacheStore.get(id);
  }

  patchCache(id: string, key: string, value: unknown): void {
    this.cacheStore.patch(id, key, value);
    this.emit(id, { type: "cache.changed", key });
  }

  saveCache(id: string, value: unknown): void {
    this.cacheStore.save(id, value);
    this.emit(id, { type: "cache.changed", key: null });
  }

  /** 清空单个插件的隔离缓存：不动它的 setting.json 和 data.json，并通知插件失效内存缓存 */
  clearCache(id: string): void {
    const valid = safeId(id);
    this.cacheStore.drop(valid);
    if (this.dirs.cacheDir) {
      fs.rmSync(path.join(this.dirs.cacheDir, valid), {
        recursive: true,
        force: true,
      });
    }
    this.emit(valid, { type: "cache.cleared" });
  }

  /** 清空所有插件缓存（保留各插件的 setting.json 和 data.json） */
  clearAllCaches(): void {
    const ids = new Set<string>([
      ...this.cacheStore.ids(),
      ...this.listeners.keys(),
    ]);
    if (this.dirs.cacheDir && fs.existsSync(this.dirs.cacheDir)) {
      for (const entry of fs.readdirSync(this.dirs.cacheDir)) {
        if (PLUGIN_ID.test(entry)) ids.add(entry);
      }
    }
    for (const id of ids) this.clearCache(id);
  }

  /** 一个组件现在的样子；null 是插件撤回了内容 */
  setView(id: string, widget: string, view: unknown): void {
    const key = widgetIdOf(id, widget);
    if (view === null) {
      if (this.views.delete(key))
        this.events.publish("plugins.widgetView", { widget: key, view: null });
      return;
    }
    const r = record(view);
    if (!r || typeof r.shape !== "string")
      throw new ApiError(ERRORS.invalid, { field: "view" });
    if (JSON.stringify(r).length > WIDGET_VIEW_MAX_BYTES)
      throw new ApiError(ERRORS.tooLarge);
    this.views.set(key, r);
    this.events.publish("plugins.widgetView", { widget: key, view: r });
  }

  listViews(): { views: Record<string, Record<string, unknown>> } {
    return { views: Object.fromEntries(this.views) };
  }

  /** 插件停了：它交过的组件内容都撤回 */
  forgetViews(id: string): void {
    for (const key of [...this.views.keys()]) {
      if (key.startsWith(`${id}.`))
        this.setView(id, key.slice(id.length + 1), null);
    }
  }

  /** 卸载且不留数据：彻底删掉该插件的 setting.json、data.json 与隔离缓存 */
  forgetAll(id: string): void {
    const valid = safeId(id);
    this.settingFiles.get(valid)?.discard();
    this.settingFiles.delete(valid);
    this.settingsMem.delete(valid);
    this.dataStore.drop(valid);
    this.cacheStore.drop(valid);
    this.secrets.drop(valid);
    if (this.dirs.stateDir) {
      fs.rmSync(path.join(this.dirs.stateDir, valid), {
        recursive: true,
        force: true,
      });
    }
    if (this.dirs.cacheDir) {
      fs.rmSync(path.join(this.dirs.cacheDir, valid), {
        recursive: true,
        force: true,
      });
    }
  }

  /** 插件那边订阅自己的事件；返回停止的函数 */
  subscribe(id: string, fn: (e: PluginEvent) => void): () => void {
    let set = this.listeners.get(id);
    if (!set) {
      set = new Set();
      this.listeners.set(id, set);
    }
    set.add(fn);
    return () => set.delete(fn);
  }

  flush(): void {
    for (const f of this.settingFiles.values()) f.flush();
    this.dataStore.flush();
    this.cacheStore.flush();
  }

  /** 全部插件的事件（插件 2.0 转给页面用）；返回停止的函数 */
  subscribeAll(fn: (id: string, e: PluginEvent) => void): () => void {
    this.everyone.add(fn);
    return () => this.everyone.delete(fn);
  }

  private emit(id: string, e: PluginEvent): void {
    for (const fn of this.listeners.get(id) ?? []) fn(e);
    for (const fn of this.everyone) fn(id, e);
  }
}
