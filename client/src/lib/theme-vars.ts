import {
  deriveByContrast,
  ensureContrast,
  fromOklch,
  mixOklch,
  oklch,
  pickInk,
  toRgba,
} from "../../../server/src/contract/theme/color.ts";
import { THEME_RULES, type Theme } from "../../../server/src/contract/theme/themes.ts";

/**
 * 一套主题（方案 × 明暗）推出来的全部样式变量，写到 <html> 上（hooks/use-look.ts），
 * 同时经 plugins/plugin-frame.tsx 的 currentTheme() 自动同步给所有插件 iframe。
 *
 * 规则全收口在此，组件与样式表只用变量名、不各自 color-mix（docs/rules/07-color.md）：
 * 1. 五层表面阶梯：L0(--window/--sidebar) → L1(--surface-tool) → L2(--background) → L3(--card) → L4(--popover)
 * 2. 两级分界线：--border-strong（结构块分界，对两侧底色 ≥ 1.65）与 --border（装饰/行间，≥ 1.28）
 * 3. 四档文字：--foreground / --muted-foreground（≥ 4.5）/ --text-placeholder（≥ 3.0）/ --text-disabled（≥ 2.2）
 * 4. 强调色四态：--primary-soft / --primary-hover / --primary-border / --primary（及 ≥ 4.5 的 --primary-text）
 * 5. 完整语义与代码改动色：ok / warn / destructive(danger) / info 及 diff 增删改重命名全套变量
 */
export function themeVars(theme: Theme): Record<string, string> {
  const dark = theme.scheme === "dark";
  const dir = dark ? "lighter" : "darker";
  const inkRgb = dark ? "255 255 255" : "0 0 0";
  const alphaInk = (alpha: number) => `rgb(${inkRgb} / ${alpha})`;

  // —— 1. 五层表面阶梯 ——
  const windowBg = theme.bg;
  const panelBg = theme.panel;
  // L1 工具视图底取 L0(窗口/菜单) 与 L2(主面板) 在 OKLab 空间的中点：
  // 既比对话收一档退居辅助位，又与最左侧菜单明显分层、不再融成一片
  const surfaceTool = mixOklch(windowBg, panelBg, 0.5);
  const cardBg = theme.tile;
  // L4 浮层底：深色比卡片再抬一档（+0.040 OKLCH L）；浅色卡片已到纯白，浮层保持纯白并靠结构边与深阴影区分
  const tileO = oklch(cardBg);
  const popoverBg = dark ? fromOklch(Math.min(tileO.l + 0.04, 0.49), tileO.c, tileO.h) : "#ffffff";

  const allGrounds = [windowBg, surfaceTool, panelBg, cardBg, popoverBg];
  const workGrounds = [windowBg, surfaceTool, panelBg];

  // —— 2. 四档文字（对所有 5 层底色保底） ——
  const foreground = ensureContrast(theme.text, allGrounds, THEME_RULES.textContrastMin, dir);
  const mutedForeground = ensureContrast(theme.muted, allGrounds, THEME_RULES.textContrastMin, dir);
  const textPlaceholder = deriveByContrast(mutedForeground, allGrounds, 3.15, dir, 0.015);
  const textDisabled = deriveByContrast(mutedForeground, allGrounds, 2.3, dir, 0.012);

  // —— 3. 两级分界线与输入框描边（纯色 #rrggbb，保证在 1px 缝与各层底色上对比度稳定可测） ——
  const borderStrong = deriveByContrast(dark ? panelBg : windowBg, workGrounds, dark ? 1.8 : 1.72, dir, 0.018);
  const borderSoft = deriveByContrast(dark ? cardBg : panelBg, [panelBg, cardBg], 1.32, dir, 0.014);
  const inputBorder = deriveByContrast(dark ? cardBg : panelBg, [panelBg, cardBg], 1.52, dir, 0.016);

  // —— 4. 强调色四态与可读字色 ——
  // 极端自定义主题若强调色与面板底过近，自动微调到 ≥ 3.0（WCAG 非文本控件底线）
  const primary = ensureContrast(theme.accent, [panelBg], THEME_RULES.primaryContrastMin, dir);
  const primaryInk = pickInk(primary);
  const primaryText = ensureContrast(primary, [surfaceTool, panelBg, cardBg], THEME_RULES.textContrastMin, dir);
  const primarySoft = toRgba(primary, dark ? 0.15 : 0.11);
  const primaryHover = toRgba(primary, dark ? 0.23 : 0.18);
  const primaryBorder = toRgba(primary, dark ? 0.44 : 0.38);
  const sashHover = toRgba(primary, dark ? 0.52 : 0.48);
  const dragOverlay = toRgba(primary, dark ? 0.18 : 0.14);

  // —— 5. 语义状态色 + 代码改动 / Git Diff 色（宿主与插件 iframe 共用同一套） ——
  const statusGrounds = [surfaceTool, panelBg];
  const ok = ensureContrast(theme.ok, statusGrounds, THEME_RULES.statusContrastMin, dir);
  const warn = ensureContrast(theme.warn, statusGrounds, THEME_RULES.statusContrastMin, dir);
  const danger = ensureContrast(theme.danger, statusGrounds, THEME_RULES.statusContrastMin, dir);
  const info = ensureContrast(theme.info, statusGrounds, THEME_RULES.statusContrastMin, dir);

  const softAlpha = dark ? 0.14 : 0.11;
  const edgeAlpha = dark ? 0.34 : 0.3;
  const diffBgAlpha = dark ? 0.14 : 0.12;
  const diffStrongAlpha = dark ? 0.28 : 0.24;

  // —— 6. 光（product.md 第 142 条：用户嫌颜色单调、看久了累，要「略微增加一些渐变色……光线追踪」）——
  // 窗口底：左上一团暖光（强调色）落在菜单上，右下一团很淡的冷光（info 色）——一暖一冷，眼睛有冷暖可以歇，不再是一整块死灰。
  // 画布：顶上一层从上往下的柔光（像屋顶的灯），再叠一点强调色；越往下越干净，正文区不受影响。
  // 都是静态背景，不动画；数值都压在 4–9% 之间，文字对底色的对比度按没有光时的底色算仍成立。
  const warm = toRgba(primary, dark ? 0.1 : 0.08);
  const cool = toRgba(theme.info, dark ? 0.06 : 0.05);
  const appGlow =
    `radial-gradient(560px 460px at -4% -6%, ${warm}, transparent 72%), ` +
    `radial-gradient(720px 520px at 104% 108%, ${cool}, transparent 70%), ` +
    (theme.glow
      ? `radial-gradient(900px 520px at 50% -18%, ${toRgba(primary, dark ? 0.12 : 0.08)}, transparent 64%), `
      : "");
  const sky = dark ? "rgb(255 255 255 / 0.035)" : "rgb(255 255 255 / 0.55)";
  const panelGlow =
    `radial-gradient(1100px 420px at 50% -12%, ${sky}, transparent 70%), ` +
    `radial-gradient(640px 420px at 100% 100%, ${toRgba(theme.info, dark ? 0.05 : 0.04)}, transparent 70%), ` +
    `radial-gradient(760px 380px at 50% -18%, ${toRgba(primary, theme.glow ? (dark ? 0.065 : 0.045) : dark ? 0.035 : 0.03)}, transparent 64%)`;
  // 跟着鼠标走的高光（.dm-lit，motion.css）：卡片上一小片柔光，像手电扫过去
  const pointerLight = dark ? "rgb(255 255 255 / 0.07)" : "rgb(255 255 255 / 0.7)";

  // —— 7. 圆角阶梯 ——
  const radius = Math.max(6, Math.min(14, Math.round(theme.radius * 0.75)));
  const tileRadius = Math.min(26, Math.round(theme.radius * 1.35) + 8);
  const tilePillRadius = theme.radius >= 6 ? "9999px" : `${tileRadius}px`;

  // 浅色阴影与遮罩沿窗口底色相落到极暗处：暖底（如陶土）透出暖暗影，冷底透出冷暗影，不再写死冷蓝灰
  const winO = oklch(windowBg);
  const lightShadow = (alpha: number) => toRgba(fromOklch(0.18, Math.min(winO.c, 0.016), winO.h), alpha);
  const darkScrim = (alpha: number) => toRgba(fromOklch(0.14, Math.min(winO.c, 0.012), winO.h), alpha);

  return {
    "color-scheme": theme.scheme,
    // —— shadcn 兼容核心变量 ——
    "--background": panelBg,
    "--foreground": foreground,
    "--card": cardBg,
    "--card-foreground": foreground,
    "--popover": popoverBg,
    "--popover-foreground": foreground,
    "--primary": primary,
    "--primary-foreground": primaryInk,
    "--secondary": alphaInk(dark ? 0.08 : 0.055),
    // 分组卡（设置里一组设置、一张服务清单）：底色比所在的面浮起一点，边线很淡，不用 --border 那种硬线
    "--group": alphaInk(dark ? 0.045 : 0.035),
    "--group-ring": alphaInk(dark ? 0.07 : 0.06),
    "--secondary-foreground": foreground,
    "--muted": alphaInk(dark ? 0.08 : 0.055),
    "--muted-foreground": mutedForeground,
    "--accent": alphaInk(dark ? 0.13 : 0.095),
    "--accent-foreground": foreground,
    "--destructive": danger,
    "--border": borderSoft,
    "--input": inputBorder,
    "--ring": primary,
    "--radius": `${radius}px`,
    // 菜单：L0 纯色窗口底，不透出光晕（用户 2026-12-01 截图指出过渐变）
    "--sidebar": windowBg,
    "--sidebar-foreground": foreground,
    "--sidebar-primary": primary,
    "--sidebar-primary-foreground": primaryInk,
    // 菜单里选中的一行：深色是浮起一点的亮，浅色是半透明的白，像一片纸垫在下面（不用压暗的灰块）
    "--sidebar-accent": dark ? alphaInk(0.1) : "rgb(255 255 255 / 0.66)",
    "--sidebar-accent-foreground": foreground,
    "--sidebar-border": borderStrong,
    "--sidebar-ring": primary,
    // —— 层次、线条、四档文字、强调色四态 ——
    "--app-bg": `${appGlow}${windowBg}`,
    "--window": windowBg,
    "--surface-tool": surfaceTool,
    "--border-strong": borderStrong,
    "--text-placeholder": textPlaceholder,
    "--text-disabled": textDisabled,
    "--primary-text": primaryText,
    "--primary-soft": primarySoft,
    "--primary-hover": primaryHover,
    "--primary-border": primaryBorder,
    "--sash-hover": sashHover,
    "--drag-overlay": dragOverlay,
    "--panel-glow": panelGlow,
    "--pointer-light": pointerLight,
    // 代码高亮（shiki 的 CSS 变量主题，lib/highlighter.tsx）：都从语义色推，对比度已由 ensureContrast 守着
    "--shiki-foreground": "var(--foreground)",
    "--shiki-background": "transparent",
    "--shiki-token-comment": "var(--muted-foreground)",
    "--shiki-token-keyword": "color-mix(in oklab, var(--primary) 78%, var(--foreground))",
    "--shiki-token-string": "var(--ok)",
    "--shiki-token-string-expression": "var(--ok)",
    "--shiki-token-function": "var(--info)",
    "--shiki-token-constant": "color-mix(in oklab, var(--warn) 72%, var(--foreground))",
    "--shiki-token-parameter": "color-mix(in oklab, var(--foreground) 82%, transparent)",
    "--shiki-token-punctuation": "var(--muted-foreground)",
    "--shiki-token-link": "var(--info)",
    "--shiki-ansi-black": "var(--muted-foreground)",
    "--shiki-ansi-red": "var(--destructive)",
    "--shiki-ansi-green": "var(--ok)",
    "--shiki-ansi-yellow": "var(--warn)",
    "--shiki-ansi-blue": "var(--info)",
    "--shiki-ansi-magenta": "var(--primary)",
    "--shiki-ansi-cyan": "var(--info)",
    "--shiki-ansi-white": "var(--foreground)",
    "--shiki-ansi-bright-black": "var(--muted-foreground)",
    "--shiki-ansi-bright-red": "var(--destructive)",
    "--shiki-ansi-bright-green": "var(--ok)",
    "--shiki-ansi-bright-yellow": "var(--warn)",
    "--shiki-ansi-bright-blue": "var(--info)",
    "--shiki-ansi-bright-magenta": "var(--primary)",
    "--shiki-ansi-bright-cyan": "var(--info)",
    "--shiki-ansi-bright-white": "var(--foreground)",
    // —— 语义状态色（宿主 + 插件统一） ——
    "--ok": ok,
    "--ok-soft": toRgba(ok, softAlpha),
    "--ok-border": toRgba(ok, edgeAlpha),
    "--warn": warn,
    "--warn-soft": toRgba(warn, softAlpha),
    "--warn-border": toRgba(warn, edgeAlpha),
    "--destructive-soft": toRgba(danger, softAlpha),
    "--destructive-border": toRgba(danger, edgeAlpha),
    "--danger": danger,
    "--danger-soft": toRgba(danger, softAlpha),
    "--danger-border": toRgba(danger, edgeAlpha),
    "--info": info,
    "--info-soft": toRgba(info, softAlpha),
    "--info-border": toRgba(info, edgeAlpha),
    // —— 代码改动 / Git Diff 语义色（文件树 M/A/D/R 与 diff 增删行） ——
    "--diff-add": ok,
    "--diff-add-bg": toRgba(ok, diffBgAlpha),
    "--diff-add-strong": toRgba(ok, diffStrongAlpha),
    "--diff-del": danger,
    "--diff-del-bg": toRgba(danger, diffBgAlpha),
    "--diff-del-strong": toRgba(danger, diffStrongAlpha),
    "--diff-mod": warn,
    "--diff-mod-bg": toRgba(warn, diffBgAlpha),
    "--diff-rename": info,
    "--diff-hunk-bg": toRgba(info, dark ? 0.12 : 0.1),
    // —— 桌面/灵动岛与组件材质（保留既有命名不破坏外部依赖） ——
    "--notch": "#000000",
    "--notch-foreground": "#f5f5f7",
    "--lift-shadow": dark ? "rgb(0 0 0 / 0.38)" : lightShadow(0.24),
    "--shadow-badge": dark ? "0 2px 6px rgb(0 0 0 / 0.32)" : `0 2px 6px ${lightShadow(0.22)}`,
    "--scrim": dark ? "rgb(0 0 0 / 0.48)" : lightShadow(0.28),
    // 手机侧滑抽屉右侧窄条用更实的遮罩：既保留点空白收回的空间提示，又彻底压住底下高亮组件不显突兀
    "--scrim-drawer": dark ? "rgb(0 0 0 / 0.88)" : lightShadow(0.56),
    "--tile-radius": `${tileRadius}px`,
    "--tile-pill-radius": tilePillRadius,
    "--tile-surface": dark
      ? `linear-gradient(180deg, ${fromOklch(Math.min(tileO.l + 0.02, 0.52), tileO.c, tileO.h)}, ${cardBg})`
      : "linear-gradient(180deg, #ffffff, #ffffff)",
    "--lyrics-scrim": dark ? darkScrim(0.46) : "rgb(255 255 255 / 0.56)",
    "--lyrics-shadow": dark ? "0 1px 8px rgb(0 0 0 / 0.62)" : "0 1px 6px rgb(255 255 255 / 0.78)",
    "--shadow-tile": dark
      ? "inset 0 0 0 1px rgb(255 255 255 / 0.12), inset 0 1px 0.5px rgb(255 255 255 / 0.20), inset 0 -1px 0 rgb(255 255 255 / 0.04), 0 1px 2px rgb(0 0 0 / 0.26), 0 10px 26px rgb(0 0 0 / 0.30)"
      : `inset 0 0 0 1px ${lightShadow(0.09)}, inset 0 1px 0 rgb(255 255 255 / 0.96), 0 1px 2px ${lightShadow(0.06)}, 0 8px 22px ${lightShadow(0.08)}`,
    "--shadow-tile-hover": dark
      ? "inset 0 0 0 1px rgb(255 255 255 / 0.18), inset 0 1px 0.5px rgb(255 255 255 / 0.26), 0 4px 12px rgb(0 0 0 / 0.32), 0 16px 36px rgb(0 0 0 / 0.40)"
      : `inset 0 0 0 1px ${lightShadow(0.13)}, inset 0 1px 0 rgb(255 255 255 / 1), 0 2px 6px ${lightShadow(0.08)}, 0 12px 28px ${lightShadow(0.11)}`,
    // 输入框：照 Claude 客户端的 float / lifted 两档阴影（细描边 + 两层落影），聚焦时描边换成强调色的淡环
    "--shadow-composer": dark
      ? "0 0 0 0.5px rgb(255 255 255 / 0.06), 0 2px 8px rgb(0 0 0 / 0.30), 0 12px 32px rgb(0 0 0 / 0.25)"
      : `0 0 0 0.5px ${lightShadow(0.05)}, 0 2px 8px ${lightShadow(0.04)}, 0 12px 32px ${lightShadow(0.03)}`,
    // 聚焦不再套强调色的粗环（截图里一圈橙太抢眼，2026-12-14）：描边提亮一点、落影抬高一档，像被拿起来
    "--shadow-composer-focus": dark
      ? "0 0 0 0.5px rgb(255 255 255 / 0.10), 0 4px 12px rgb(0 0 0 / 0.34), 0 16px 40px rgb(0 0 0 / 0.32)"
      : `0 0 0 0.5px ${lightShadow(0.08)}, 0 4px 12px ${lightShadow(0.06)}, 0 16px 40px ${lightShadow(0.07)}`,
    // 内容画布：浮在窗口底上的那一块，一圈极淡的边 + 柔和落影
    "--shadow-canvas": dark
      ? "0 0 0 1px rgb(255 255 255 / 0.055), 0 1px 2px rgb(0 0 0 / 0.30), 0 10px 30px rgb(0 0 0 / 0.32)"
      : `0 0 0 1px ${lightShadow(0.07)}, 0 1px 2px ${lightShadow(0.05)}, 0 10px 30px ${lightShadow(0.06)}`,
    "--shadow-dialog": dark
      ? "0 32px 96px rgb(0 0 0 / 0.64)"
      : `0 20px 60px ${lightShadow(0.18)}, 0 4px 14px ${lightShadow(0.09)}`,
  };
}
