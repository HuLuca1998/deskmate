/**
 * 颜色的基本运算：解析、混色、亮度、对比度。主题推导和对比度测试都靠它。
 * 只认 #rrggbb 这一种写法——主题表和自定义主题存的都是这种。
 */

/** #rrggbb 解析成 0–1 的三个通道；不是这种写法就返回 undefined */
export function parseHex(color: string): [number, number, number] | undefined {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!match) return undefined;
  const channel = (hex: string | undefined) =>
    Number.parseInt(hex ?? "0", 16) / 255;
  return [channel(match[1]), channel(match[2]), channel(match[3])];
}

/** 这个颜色算不算浅色——压在它上面的字要换成深色 */
export function isLight(color: string): boolean {
  const rgb = parseHex(color);
  if (!rgb) return false;
  const [r, g, b] = rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6;
}

/** 两个颜色按比例混在一起，amount 是第二个颜色占多少 */
export function mix(a: string, b: string, amount: number): string {
  const ca = parseHex(a) ?? [0, 0, 0];
  const cb = parseHex(b) ?? [0, 0, 0];
  const hex = ca
    .map((channel, i) => {
      const value = channel + ((cb[i] ?? 0) - channel) * amount;
      return Math.round(value * 255)
        .toString(16)
        .padStart(2, "0");
    })
    .join("");
  return `#${hex}`;
}

/** 一个颜色的相对亮度（WCAG 的算法） */
function luminance(color: string): number {
  const [r, g, b] = (parseHex(color) ?? [0, 0, 0]).map((v) =>
    v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
  ) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 两个颜色的对比度，1 到 21。正文和次要小字对它们的底色都要 ≥ 4.5（WCAG AA） */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (hi + 0.05) / (lo + 0.05);
}
