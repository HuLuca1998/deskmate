/**
 * 上下文压缩（adr-019 补记 2026-12-23，product.md 第 153 条）：压缩是 agent 自己做的，Deskmate 只替主人定「用到多少就压」。
 * 值存在对话（和角色）的 chosen 里，键是下面这个：它不是 agent 报的配置项，接会话后重设配置项时会被跳过，
 * 换来的是角色、派活、调用记录不用另开字段就都带得过去。没有这一项就是「自动」：按 agent 自己的默认。
 */
export const COMPACT_KEY = "compact_at";

const MIN = 50_000;
const MAX = 2_000_000;

/** 读一个阈值（token 数）：不是整数、出了范围的不认 */
export function readCompactAt(v: unknown): number | undefined {
  const n = typeof v === "string" && /^\d{1,8}$/.test(v) ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n >= MIN && n <= MAX
    ? n
    : undefined;
}

/** 在 chosen 里换上新的压缩线；null 是回到自动 */
export function withCompact(
  chosen: Readonly<Record<string, string>>,
  line: number | null,
): Record<string, string> {
  const { [COMPACT_KEY]: _old, ...rest } = chosen;
  return line === null ? rest : { ...rest, [COMPACT_KEY]: String(line) };
}

const STEPS = [
  100_000, 150_000, 200_000, 300_000, 400_000, 500_000, 800_000,
] as const;
/** 最多给几档：窗口大的（100 万）从大的留起 */
const MOST = 5;

/**
 * 给主人挑的几档。size 是这个模型的窗口（还不知道就只给不挑窗口的几档）：超过窗口 85% 的不给，agent 自己先压了，选了没用；
 * 现在选着的值不在里面（角色里按数写的）也要列出来
 */
export function compactChoices(size?: number, now?: number): number[] {
  const fit =
    size === undefined
      ? STEPS.slice(0, MOST)
      : STEPS.filter((n) => n <= size * 0.85).slice(-MOST);
  return [...new Set(now === undefined ? fit : [...fit, now])].sort(
    (a, b) => a - b,
  );
}
