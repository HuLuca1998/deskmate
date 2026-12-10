import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Settings } from "../../../server/src/contract/settings.ts";
import type { CustomTheme, Scheme } from "../../../server/src/contract/theme/themes.ts";
import { resolveTheme } from "../../../server/src/contract/theme/themes.ts";
import { resolveLocale } from "../i18n/language.ts";
import { themeVars } from "../lib/theme-vars.ts";

export const DARK_QUERY = "(prefers-color-scheme: dark)";

/** 把指定主题方案 × 明暗对应的变量写到 <html> 上并同步 .dark 类（主界面与出错兜底页共用） */
export function applyThemeVars(palette: string, scheme: Scheme, custom: CustomTheme): void {
  const html = document.documentElement;
  const theme = resolveTheme(palette, scheme, custom);
  for (const [name, value] of Object.entries(themeVars(theme))) html.style.setProperty(name, value);
  html.classList.toggle("dark", scheme === "dark");
  // 手机浏览器状态栏颜色跟顶栏底色同步（mobile-native §10）
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = theme.panel;
}

/**
 * 现在实际是深是浅：明暗交给了系统的 nativeTheme（主进程），页面里的 prefers-color-scheme 就是它的结果，
 * 选「跟随系统」时也自动跟着 macOS 变。
 */
function useScheme(mode: Settings["appearance"]["mode"]): Scheme {
  const [dark, setDark] = useState(() => window.matchMedia(DARK_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(DARK_QUERY);
    const sync = () => setDark(query.matches);
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  if (mode === "dark" || mode === "light") return mode;
  return dark ? "dark" : "light";
}

/**
 * 主题和语言套到页面上：方案 × 明暗 → 变量写到 <html> 上，深色再挂 .dark（shadcn 的深色变体认它）；
 * 语言跟随系统时看系统的语言。客户端窗口和固定在桌面的小窗口都用它。
 * onLookChange：换了方案或明暗时调（客户端拿来重播入场）；拖着调自定义颜色时不调，不然每动一下都在抖。
 */
export function useLook(settings: Settings, onLookChange?: () => void): Scheme {
  const { i18n } = useTranslation();
  const scheme = useScheme(settings.appearance.mode);
  const palette = settings.appearance.palette;
  const lastLook = useRef(`${palette}/${scheme}`);
  const changed = useRef(onLookChange);
  changed.current = onLookChange;
  useLayoutEffect(() => {
    applyThemeVars(palette, scheme, settings.custom);
    const look = `${palette}/${scheme}`;
    if (lastLook.current !== look) {
      lastLook.current = look;
      changed.current?.();
    }
  }, [palette, scheme, settings.custom]);
  useEffect(() => {
    void i18n.changeLanguage(resolveLocale(settings.language, navigator.language));
  }, [settings.language, i18n]);
  return scheme;
}
