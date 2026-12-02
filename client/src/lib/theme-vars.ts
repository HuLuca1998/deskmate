import { isLight } from "../../../server/src/contract/theme/color.ts";
import type { Theme } from "../../../server/src/contract/theme/themes.ts";

/**
 * 一套主题（方案 × 明暗）推出来的全部样式变量，写到 <html> 上（app.tsx 的 useTheme）。
 * 名字照 shadcn 的那一套（--background、--primary……），Tailwind 的 bg-card、text-muted-foreground
 * 这些类就是读它们；再加几样 shadcn 没有的（窗口底、组件格的阴影和圆角、状态色）。
 * 颜色规矩见 docs/rules/07-color.md。
 */
export function themeVars(theme: Theme): Record<string, string> {
  const dark = theme.scheme === "dark";
  // 深色主题里用白色的不同透明度来叠层次，浅色主题里用黑色
  const ink = dark ? "255 255 255" : "0 0 0";
  const a = (alpha: number) => `rgb(${ink} / ${alpha})`;
  const accentMix = (pct: number) => `color-mix(in srgb, ${theme.accent} ${pct}%, transparent)`;
  const glow = theme.glow
    ? `radial-gradient(900px 520px at 10% -12%, ${accentMix(dark ? 17 : 12)}, transparent 62%), `
    : "";
  const radius = Math.max(6, Math.min(14, Math.round(theme.radius * 0.75)));
  const tileRadius = Math.min(26, Math.round(theme.radius * 1.35) + 8);
  const tilePillRadius = theme.radius >= 6 ? "9999px" : `${tileRadius}px`;
  const accentInk = isLight(theme.accent) ? "#0d0f1a" : "#ffffff";
  return {
    "color-scheme": theme.scheme,
    // —— shadcn 的那一套 ——
    "--background": theme.panel,
    "--foreground": theme.text,
    "--card": theme.tile,
    "--card-foreground": theme.text,
    "--popover": theme.panel,
    "--popover-foreground": theme.text,
    "--primary": theme.accent,
    // 压在强调色上的字和图标：强调色亮就用深的，暗就用白的
    "--primary-foreground": accentInk,
    "--secondary": a(dark ? 0.065 : 0.05),
    "--secondary-foreground": theme.text,
    "--muted": a(dark ? 0.065 : 0.05),
    "--muted-foreground": theme.muted,
    "--accent": a(dark ? 0.13 : 0.1),
    "--accent-foreground": theme.text,
    "--destructive": theme.danger,
    "--border": a(dark ? 0.09 : 0.09),
    "--input": a(dark ? 0.12 : 0.12),
    "--ring": theme.accent,
    "--radius": `${radius}px`,
    // 菜单：平的窗口底色，不透出光晕（用户 2026-12-01 截图指出过渐变）
    "--sidebar": theme.bg,
    "--sidebar-foreground": theme.text,
    "--sidebar-primary": theme.accent,
    "--sidebar-primary-foreground": accentInk,
    "--sidebar-accent": a(dark ? 0.13 : 0.1),
    "--sidebar-accent-foreground": theme.text,
    "--sidebar-border": a(0.09),
    "--sidebar-ring": theme.accent,
    // —— Deskmate 自己加的 ——
    /** 窗口底：面板之间 1 像素的缝里透出来的颜色，带光晕的方案叠一层 */
    "--app-bg": `${glow}${theme.bg}`,
    /** 不带光晕的窗口底 */
    "--window": theme.bg,
    "--panel-glow": theme.glow
      ? `radial-gradient(720px 420px at 14% -6%, ${accentMix(dark ? 9 : 7)}, transparent 66%)`
      : "none",
    /** 灵动岛顶上那一条：和刘海、摄像头的外壳一样黑，哪个主题都不变；上面的字和图标用浅的 */
    "--notch": "#000000",
    "--notch-foreground": "#f5f5f7",
    /** 拿起来的组件（拖动的影子）下面的阴影颜色；减号角标的阴影 */
    "--lift-shadow": dark ? "rgb(0 0 0 / 0.38)" : "rgb(15 23 42 / 0.24)",
    "--shadow-badge": dark ? "0 2px 6px rgb(0 0 0 / 0.32)" : "0 2px 6px rgb(15 23 42 / 0.22)",
    /** 对话框后面的遮罩：深色用黑，浅色用带蓝灰的暗色（纯黑在浅底上发脏，07-color §1） */
    "--scrim": dark ? "rgb(0 0 0 / 0.45)" : "rgb(15 23 42 / 0.28)",
    "--ok": theme.ok,
    "--warn": theme.warn,
    "--tile-radius": `${tileRadius}px`,
    "--tile-pill-radius": tilePillRadius,
    "--tile-surface": dark
      ? "linear-gradient(180deg, color-mix(in srgb, var(--foreground) 5%, var(--card)), var(--card))"
      : "linear-gradient(180deg, color-mix(in srgb, rgb(255 255 255) 45%, var(--card)), var(--card))",
    "--lyrics-scrim": dark ? "rgb(10 12 18 / 0.46)" : "rgb(255 255 255 / 0.56)",
    "--lyrics-shadow": dark ? "0 1px 8px rgb(0 0 0 / 0.62)" : "0 1px 6px rgb(255 255 255 / 0.78)",
    "--shadow-tile": dark
      ? "inset 0 0 0 1px rgb(255 255 255 / 0.13), inset 0 1px 0.5px rgb(255 255 255 / 0.22), inset 0 -1px 0 rgb(255 255 255 / 0.04), 0 1px 2px rgb(0 0 0 / 0.26), 0 10px 26px rgb(0 0 0 / 0.30)"
      : "inset 0 0 0 1px rgb(15 23 42 / 0.08), inset 0 1px 0 rgb(255 255 255 / 0.96), 0 1px 2px rgb(15 23 42 / 0.055), 0 8px 22px rgb(15 23 42 / 0.07)",
    "--shadow-tile-hover": dark
      ? "inset 0 0 0 1px rgb(255 255 255 / 0.19), inset 0 1px 0.5px rgb(255 255 255 / 0.28), 0 4px 12px rgb(0 0 0 / 0.32), 0 16px 36px rgb(0 0 0 / 0.40)"
      : "inset 0 0 0 1px rgb(15 23 42 / 0.11), inset 0 1px 0 rgb(255 255 255 / 1), 0 2px 6px rgb(15 23 42 / 0.07), 0 12px 28px rgb(15 23 42 / 0.10)",
    // 浅色用带一点蓝灰的暗色，纯黑的阴影在浅底上发脏（07-color §1）
    "--shadow-dialog": dark
      ? `0 32px 96px rgb(0 0 0 / 0.62)`
      : `0 20px 60px rgb(15 23 42 / 0.16), 0 4px 14px rgb(15 23 42 / 0.08)`,
  };
}
