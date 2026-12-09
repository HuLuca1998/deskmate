/**
 * 颜色的基本运算：解析、混色、亮度、对比度、OKLCH 感知色空间换算与对比度求解。
 * 主题表、变量推导、自定义主题钳制和对比度守护测试都共用这里，零外部依赖。
 * 只认 #rrggbb 这一种写法——主题表和自定义主题存的都是这种。
 */

export interface Oklch {
  /** 感知亮度，0（纯黑）到 1（纯白） */
  l: number;
  /** 色度（饱和度），≥ 0 */
  c: number;
  /** 色相角，0–360 度 */
  h: number;
}

/** #rrggbb 解析成 0–1 的三个通道；不是这种写法就返回 undefined */
export function parseHex(color: string): [number, number, number] | undefined {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!match) return undefined;
  const channel = (hex: string | undefined) =>
    Number.parseInt(hex ?? "0", 16) / 255;
  return [channel(match[1]), channel(match[2]), channel(match[3])];
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function toHex(rgb: [number, number, number]): string {
  return `#${rgb
    .map((v) =>
      Math.round(clamp01(v) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(c: number): number {
  const clamped = clamp01(c);
  return clamped <= 0.0031308
    ? 12.92 * clamped
    : 1.055 * clamped ** (1 / 2.4) - 0.055;
}

/** 这个颜色算不算浅色——压在它上面的字要换成深色 */
export function isLight(color: string): boolean {
  const rgb = parseHex(color);
  if (!rgb) return false;
  const [r, g, b] = rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6;
}

/** 两个颜色在 sRGB 空间按比例混在一起，amount 是第二个颜色占多少 */
export function mix(a: string, b: string, amount: number): string {
  const ca = parseHex(a) ?? [0, 0, 0];
  const cb = parseHex(b) ?? [0, 0, 0];
  return toHex([
    ca[0] + (cb[0] - ca[0]) * amount,
    ca[1] + (cb[1] - ca[1]) * amount,
    ca[2] + (cb[2] - ca[2]) * amount,
  ]);
}

/** #rrggbb 转为短写法 rgb(r g b / alpha)，供透明浅底、描边变量使用（避免组件里散落 color-mix） */
export function toRgba(color: string, alpha: number): string {
  const rgb = parseHex(color) ?? [0, 0, 0];
  const r = Math.round(rgb[0] * 255);
  const g = Math.round(rgb[1] * 255);
  const b = Math.round(rgb[2] * 255);
  const a = Number(clamp01(alpha).toFixed(3));
  return `rgb(${r} ${g} ${b} / ${a})`;
}

/** 一个颜色的相对亮度（WCAG 2.1 算法） */
export function luminance(color: string): number {
  const [r, g, b] = (parseHex(color) ?? [0, 0, 0]).map((v) =>
    v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
  ) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 两个颜色的对比度，1 到 21。正文和次要小字对各层底色都要 ≥ 4.5（WCAG AA） */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (hi + 0.05) / (lo + 0.05);
}

/** 在深浅两种字色中选对 bg 对比度更高的那个；默认 #05060a / #ffffff 对任意色都能达到 ≥ 4.5:1 */
export function pickInk(
  bg: string,
  darkInk = "#05060a",
  lightInk = "#ffffff",
): string {
  return contrast(bg, darkInk) >= contrast(bg, lightInk) ? darkInk : lightInk;
}

/** sRGB → OKLab（Björn Ottosson 标准矩阵），用于感知均匀的层次推导 */
function toOklab(color: string): [number, number, number] {
  const [r, g, b] = (parseHex(color) ?? [0, 0, 0]).map(srgbToLinear) as [
    number,
    number,
    number,
  ];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToLinearRgb(
  L: number,
  a: number,
  b: number,
): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function inSrgbGamut(rgb: [number, number, number]): boolean {
  return (
    rgb[0] >= -1e-6 &&
    rgb[0] <= 1 + 1e-6 &&
    rgb[1] >= -1e-6 &&
    rgb[1] <= 1 + 1e-6 &&
    rgb[2] >= -1e-6 &&
    rgb[2] <= 1 + 1e-6
  );
}

/** #rrggbb → OKLCH */
export function oklch(color: string): Oklch {
  const [l, a, b] = toOklab(color);
  return {
    l,
    c: Math.hypot(a, b),
    h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360,
  };
}

/** OKLCH → #rrggbb；超出色域时优先保住亮度 L 和色相 H，二分收窄色度 C 到合法 sRGB */
export function fromOklch(l: number, c: number, h: number): string {
  const cl = clamp01(l);
  const cc = Math.max(0, c);
  const rad = (h * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  let rgb = oklabToLinearRgb(cl, cc * cos, cc * sin);
  if (!inSrgbGamut(rgb)) {
    let lo = 0;
    let hi = cc;
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      if (inSrgbGamut(oklabToLinearRgb(cl, mid * cos, mid * sin))) lo = mid;
      else hi = mid;
    }
    rgb = oklabToLinearRgb(cl, lo * cos, lo * sin);
  }
  return toHex([
    linearToSrgb(rgb[0]),
    linearToSrgb(rgb[1]),
    linearToSrgb(rgb[2]),
  ]);
}

/** 保持色相和色度，将颜色调整到目标 OKLCH 亮度 L */
export function withLightness(color: string, l: number): string {
  const { c, h } = oklch(color);
  return fromOklch(l, c, h);
}

/** 两个颜色在 OKLab 空间做感知均匀插值（用于从 bg 和 panel 推中间工具视图底） */
export function mixOklch(a: string, b: string, amount: number): string {
  const [l1, a1, b1] = toOklab(a);
  const [l2, a2, b2] = toOklab(b);
  const t = clamp01(amount);
  const l = l1 + (l2 - l1) * t;
  const oa = a1 + (a2 - a1) * t;
  const ob = b1 + (b2 - b1) * t;
  return fromOklch(
    l,
    Math.hypot(oa, ob),
    ((Math.atan2(ob, oa) * 180) / Math.PI + 360) % 360,
  );
}

/**
 * 在保持色相与色度的前提下，按指定方向沿 OKLCH L 二分微调，使结果对所有给定底色的对比度都 ≥ minRatio。
 * 已达标时原样返回；若走到端点仍不够（例如高饱和色在极亮/极暗端受色域限制），自动退向纯白/纯黑保底。
 */
export function ensureContrast(
  color: string,
  grounds: readonly string[],
  minRatio: number,
  direction: "lighter" | "darker",
): string {
  const minAgainst = (candidate: string) =>
    Math.min(...grounds.map((g) => contrast(candidate, g)));
  if (grounds.length === 0 || minAgainst(color) >= minRatio) return color;
  const { l, c, h } = oklch(color);
  const limit = direction === "lighter" ? 1 : 0;
  let lo = l;
  let hi = limit;
  let best = fromOklch(limit, c, h);
  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) / 2;
    const candidate = fromOklch(mid, c, h);
    if (minAgainst(candidate) >= minRatio) {
      best = candidate;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return best;
}

/**
 * 按目标对比度从某组底色推一个柔和颜色（用于占位文字、禁用文字、结构线、装饰线）：
 * 从最接近目标的底色出发，沿指定方向往目标亮/暗推到恰好满足 minRatio。
 */
export function deriveByContrast(
  seed: string,
  grounds: readonly string[],
  minRatio: number,
  direction: "lighter" | "darker",
  maxChroma = 0.025,
): string {
  const { c, h } = oklch(seed);
  const anchor = grounds.reduce((worst, g) => {
    const wl = oklch(worst).l;
    const gl = oklch(g).l;
    // 深色往上提亮时，最严苛底色是最亮的那层；浅色往下压暗时，最严苛底色是最暗的那层
    return direction === "lighter"
      ? gl > wl
        ? g
        : worst
      : gl < wl
        ? g
        : worst;
  });
  const start = fromOklch(oklch(anchor).l, Math.min(c, maxChroma), h);
  return ensureContrast(start, grounds, minRatio, direction);
}
