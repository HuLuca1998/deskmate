import { useTranslation } from "react-i18next";

/** 翻译：键（模块:路径）加可选参数 → 文字。i18next 自带的类型太严，传来传去时用这个宽一点的 */
export type Translate = (key: string, params?: Record<string, unknown>) => string;

/** 组件里取翻译函数和当前语言 */
export function useT(): { t: Translate; locale: string } {
  const { t, i18n } = useTranslation();
  return {
    t: (key, params) => t(key, params ?? {}) as string,
    locale: i18n.language,
  };
}
