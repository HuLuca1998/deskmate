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

/**
 * 两个地址是不是同一个仓库：`https://github.com/a/b`、`https://github.com/a/b.git`、`git@github.com:a/b.git`
 * 是同一个仓库的三种写法。归一成「主机/路径」再比：主机名不分大小写，去掉协议、用户名、端口、末尾的 `.git` 和 `/`。
 * 本机路径只去末尾的 `/`。只用来判断「是不是同一个来源」，不拿去拉代码。
 */
export function sourceKey(source: string): string {
  const s = source.trim();
  if (s.startsWith("/")) return s.replace(/\/+$/, "") || "/";
  const url = /^(?:https|ssh):\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/(.*)$/.exec(s);
  const scp = url ? null : /^[^@/]+@([^:/]+):(.*)$/.exec(s);
  const m = url ?? scp;
  if (!m) return s;
  const path = (m[2] ?? "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "");
  return `${(m[1] ?? "").toLowerCase()}/${path}`;
}
