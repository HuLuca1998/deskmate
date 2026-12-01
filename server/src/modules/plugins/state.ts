import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import {
  WIDGET_VIEW_MAX_BYTES,
  widgetIdOf,
} from "../../contract/plugins/info.ts";
import {
  patchSettingsValues,
  readSettingsValues,
  type SettingsField,
  type SettingsValue,
} from "../../contract/plugins/settings-fields.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { JsonFile } from "../../store/json-file.ts";

/** 一个插件自己的数据最多多大：放缓存、偏好够用，大块的东西不该放这里 */
export const PLUGIN_DATA_MAX_BYTES = 1024 * 1024;

/** 推给插件自己的事件（经它来源下的 __api 推送流，不进主人那条推送流） */
export type PluginEvent = {
  type: "settings.changed";
  values: Record<string, SettingsValue>;
};

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * 插件的几样状态：设置值（存盘）、自己的数据（存盘，按插件分开，看不到别的插件的，adr-004 §4）、
 * 组件现在的样子（只在内存里，插件起来后会重新交）。
 */
export class PluginState {
  private readonly settingsFile: JsonFile;
  private readonly dataFile: JsonFile;
  private readonly events: EventHub;
  private readonly views = new Map<string, Record<string, unknown>>();
  private readonly listeners = new Map<string, Set<(e: PluginEvent) => void>>();
  private settingsAll: Record<string, unknown>;
  private dataAll: Record<string, unknown>;

  constructor(settingsFile: JsonFile, dataFile: JsonFile, events: EventHub) {
    this.settingsFile = settingsFile;
    this.dataFile = dataFile;
    this.events = events;
    this.settingsAll = record(settingsFile.read()) ?? {};
    this.dataAll = record(dataFile.read()) ?? {};
  }

  settings(
    id: string,
    fields: readonly SettingsField[],
  ): Record<string, SettingsValue> {
    return readSettingsValues(fields, this.settingsAll[id]);
  }

  patchSettings(
    id: string,
    fields: readonly SettingsField[],
    patch: unknown,
  ): Record<string, SettingsValue> {
    const got = patchSettingsValues(fields, this.settings(id, fields), patch);
    if ("badKey" in got)
      throw new ApiError(ERRORS.invalid, { field: got.badKey || "values" });
    this.settingsAll = { ...this.settingsAll, [id]: got.values };
    this.settingsFile.write(this.settingsAll);
    this.events.publish("plugins.settingsChanged", { id, values: got.values });
    this.emit(id, { type: "settings.changed", values: got.values });
    return got.values;
  }

  /** 插件自己的数据：整份取、整份存 */
  data(id: string): Record<string, unknown> {
    return record(this.dataAll[id]) ?? {};
  }

  /**
   * 只改一个键（插件接口 1.1）：后台和几个页面同时存各自的东西时，整份存会互相盖掉；
   * 按键改，每次只动自己那一个键。value 为 null 是删掉这个键
   */
  patchData(id: string, key: string, value: unknown): void {
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(key))
      throw new ApiError(ERRORS.invalid, { field: "key" });
    const next = { ...this.data(id) };
    if (value === null) delete next[key];
    else next[key] = value;
    this.saveData(id, next);
  }

  saveData(id: string, value: unknown): void {
    const r = record(value);
    if (!r) throw new ApiError(ERRORS.invalid, { field: "data" });
    if (JSON.stringify(r).length > PLUGIN_DATA_MAX_BYTES)
      throw new ApiError(ERRORS.tooLarge);
    this.dataAll = { ...this.dataAll, [id]: r };
    this.dataFile.write(this.dataAll);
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

  /** 卸载且不留数据 */
  forgetAll(id: string): void {
    const { [id]: _s, ...settings } = this.settingsAll;
    const { [id]: _d, ...data } = this.dataAll;
    this.settingsAll = settings;
    this.dataAll = data;
    this.settingsFile.write(settings);
    this.dataFile.write(data);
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
    this.settingsFile.flush();
    this.dataFile.flush();
  }

  private emit(id: string, e: PluginEvent): void {
    for (const fn of this.listeners.get(id) ?? []) fn(e);
  }
}
