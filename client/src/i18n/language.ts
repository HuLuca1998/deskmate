import type { Language } from "../../../server/src/contract/settings.ts";

/** 界面真正用的两种语言（docs/rules/14-i18n.md） */
export type Locale = "zh-CN" | "en-US";
export const LOCALES: readonly Locale[] = ["zh-CN", "en-US"];

/** 设置里选的语言 → 真正用哪一种。跟随系统时：系统是中文就用中文，别的都用英文 */
export function resolveLocale(setting: Language, system: string): Locale {
  if (setting !== "system") return setting;
  return system.toLowerCase().startsWith("zh") ? "zh-CN" : "en-US";
}
