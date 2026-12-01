import {
  readField,
  readSettingsValues,
  type SettingsField,
  type SettingsValue,
} from "../../../server/src/contract/plugins/settings-fields.ts";

/** 一个插件的设置项和现在的值 */
export interface PluginSettings {
  fields: SettingsField[];
  values: Record<string, SettingsValue>;
}

/** 设置项逐项查，坏的丢掉；值按查过的设置项再查一遍，不合法的用默认值 */
export function readPluginSettings(raw: unknown): PluginSettings {
  const r = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const fields: SettingsField[] = [];
  if (Array.isArray(r.fields)) {
    for (const item of r.fields) {
      const field = readField(item);
      if (field && !fields.some((f) => f.key === field.key)) fields.push(field);
    }
  }
  return { fields, values: readSettingsValues(fields, r.values) };
}
