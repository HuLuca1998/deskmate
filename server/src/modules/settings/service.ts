import {
  patchSettings,
  readSettings,
  type Settings,
} from "../../contract/settings.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { JsonFile } from "../../store/json-file.ts";

/**
 * 设置：读、改、存盘、推送。改动是来路不明的，patchSettings 逐项查过才收（硬规矩 4）；
 * 真变了才存盘、推 settings.changed，并通知主进程自己要跟着变的（窗口底色、明暗）。
 */
export class SettingsService {
  private settings: Settings;
  private readonly file: JsonFile;
  private readonly events: EventHub;
  private readonly onChange: (settings: Settings) => void;

  constructor(
    file: JsonFile,
    events: EventHub,
    onChange: (settings: Settings) => void,
  ) {
    this.file = file;
    this.events = events;
    this.onChange = onChange;
    this.settings = readSettings(file.read());
  }

  get(): Settings {
    return this.settings;
  }

  patch(raw: unknown): Settings {
    const next = patchSettings(this.settings, raw);
    if (JSON.stringify(next) === JSON.stringify(this.settings))
      return this.settings;
    this.settings = next;
    this.file.write(next);
    this.onChange(next);
    this.events.publish("settings.changed", next);
    return next;
  }
}
