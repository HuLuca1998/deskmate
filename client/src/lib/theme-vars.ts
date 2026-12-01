import { isLight } from "../../../server/src/contract/theme/color.ts";
import type { Theme } from "../../../server/src/contract/theme/themes.ts";

/** 主题对应的全部样式变量，页面把它们写到最外层元素上 */
export function themeVars(theme: Theme): Record<string, string> {
  const dark = theme.scheme === "dark";
  // 深色主题里用白色的不同透明度来叠层次，浅色主题里用黑色
  const ink = dark ? "255 255 255" : "0 0 0";
  const a = (alpha: number) => `rgb(${ink} / ${alpha})`;
  const glow = theme.glow
    ? `radial-gradient(900px 520px at 10% -12%, color-mix(in srgb, ${theme.accent} ${dark ? 17 : 12}%, transparent), transparent 62%), `
    : "";
  const panelGlow = theme.glow
    ? `radial-gradient(720px 420px at 14% -6%, color-mix(in srgb, ${theme.accent} ${dark ? 9 : 7}%, transparent), transparent 66%)`
    : "none";
  const rLg = Math.max(8, Math.min(18, theme.radius));
  const rMd = Math.max(5, Math.min(12, Math.round(theme.radius * 0.65)));
  const rSm = Math.max(4, Math.min(8, Math.round(theme.radius * 0.45)));
  const tileR = Math.min(22, theme.radius + 6);
  const slotR = Math.max(6, Math.min(14, Math.round(tileR * 0.58)));
  return {
    "color-scheme": theme.scheme,
    "--h-bg": `${glow}${theme.bg}`,
    // 不带光晕的窗口底：菜单这种通顶的整条用它，光晕透出来会成一条上亮下黑的渐变
    "--h-bg-flat": theme.bg,
    "--h-panel-glow": panelGlow,
    "--h-text": theme.text,
    "--h-muted": theme.muted,
    "--h-panel": theme.panel,
    "--h-panel-edge": `inset 0 0 0 1px ${a(dark ? 0.06 : 0.05)}`,
    "--h-dialog": theme.panel,
    "--h-scrim": dark ? "rgb(0 0 0 / 0.56)" : "rgb(15 23 42 / 0.24)",
    "--h-dialog-shadow": dark
      ? `inset 0 0 0 1px ${a(0.09)}, 0 32px 96px rgb(0 0 0 / 0.62)`
      : `inset 0 0 0 1px ${a(0.07)}, 0 20px 60px rgb(15 23 42 / 0.16), 0 4px 14px rgb(15 23 42 / 0.08)`,
    "--h-solo-edge": a(dark ? 0.14 : 0.12),
    "--h-tile": theme.tile,
    "--h-hero-tile": `linear-gradient(168deg, color-mix(in srgb, ${theme.accent} ${dark ? 11 : 7}%, ${theme.tile}) 0%, ${theme.tile} 58%)`,
    "--h-edge": dark
      ? `inset 0 0 0 1px ${a(0.06)}, inset 0 1px 0 ${a(0.06)}`
      : `inset 0 0 0 1px ${a(0.055)}, inset 0 1px 0 rgb(255 255 255 / 0.85)`,
    "--h-shadow": dark
      ? "0 1px 1px rgb(0 0 0 / 0.24), 0 10px 26px rgb(0 0 0 / 0.26)"
      : "0 1px 2px rgb(15 23 42 / 0.05), 0 6px 18px rgb(15 23 42 / 0.055)",
    "--h-shadow-hover": dark
      ? "0 4px 12px rgb(0 0 0 / 0.28), 0 16px 36px rgb(0 0 0 / 0.36)"
      : "0 2px 6px rgb(15 23 42 / 0.06), 0 12px 28px rgb(15 23 42 / 0.09)",
    "--h-sub": a(dark ? 0.065 : 0.05),
    "--h-sub-hover": a(dark ? 0.13 : 0.1),
    "--h-line": a(dark ? 0.075 : 0.075),
    "--h-ring": theme.tile,
    "--h-accent": theme.accent,
    "--h-accent-soft": `color-mix(in srgb, ${theme.accent} ${dark ? 15 : 11}%, transparent)`,
    "--h-accent-edge": `color-mix(in srgb, ${theme.accent} ${dark ? 38 : 30}%, transparent)`,
    // 压在强调色上的字和图标：强调色亮就用深的，暗就用白的
    "--h-accent-ink": isLight(theme.accent) ? "#0d0f1a" : "#ffffff",
    "--h-ok": theme.ok,
    "--h-warn": theme.warn,
    "--h-danger": theme.danger,
    "--h-danger-soft": `color-mix(in srgb, ${theme.danger} 15%, transparent)`,
    "--h-radius": `${theme.radius}px`,
    "--h-r-lg": `${rLg}px`,
    "--h-r-md": `${rMd}px`,
    "--h-r-sm": `${rSm}px`,
    "--h-tile-radius": `${tileR}px`,
    "--h-slot-radius": `${slotR}px`,
    "--h-mono":
      'ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Monaco, monospace',
  };
}
