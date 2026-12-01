/**
 * 装插件时主人给的地址和 tag/分支（docs/adr-009-外来插件与热安装.md §4）。
 * 会原样交给 git 的命令行，所以收得很严：不许空白、不许以 - 开头（免得被当成参数）。
 */

/** 插件地址：https、ssh 的 git 地址（含 git@host:path 的简写），或本机的绝对路径（自己写插件时用） */
export function readSource(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim();
  if (s.length === 0 || s.length > 500 || s.startsWith("-") || /\s/.test(s))
    return undefined;
  if (/^https:\/\/[^/\s]+\/\S+$/.test(s)) return s;
  if (/^ssh:\/\/[^/\s]+\/\S+$/.test(s)) return s;
  if (/^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^\s:]+$/.test(s)) return s;
  if (s.startsWith("/") && !s.includes("\0")) return s;
  return undefined;
}

/** tag 或分支名：git 允许的字符里挑一个保守的子集，不许以 - 开头（免得被当成参数） */
export function readRef(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim();
  return /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,99}$/.test(s) && !s.includes("..")
    ? s
    : undefined;
}
