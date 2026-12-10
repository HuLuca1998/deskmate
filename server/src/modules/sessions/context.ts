import type { ContextSource } from "../../contract/chat/events.ts";

/**
 * 开场带入（adr-027 §9.1）：对话第一轮发出前，并行问所有开着 permissions.context 的插件要一段文字，
 * 包成 <deskmate-context> 块放在主人那句话前面。插件文字当 unknown 逐项查（硬规矩 4）。
 */

export const CONTEXT_LIMITS = {
  /** 每家限时 */
  ms: 800,
  /** 每家字数 */
  each: 4000,
  /** 合计字数 */
  total: 8000,
  items: 50,
} as const;

export interface ContextRequest {
  session: string;
  project: string;
  projectName?: string;
  agent: string;
  audience: "owner" | "peer";
}

/** 问一家：回 MCP 结果的样子（文字在 content，条目在 structuredContent.items）；超时由它自己按 ms 回错误结果 */
export type ContextAsk = (
  plugin: string,
  req: ContextRequest,
  ms: number,
) => Promise<{
  isError?: boolean;
  content: unknown[];
  structuredContent?: unknown;
}>;

const rec = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;

function textOf(content: unknown[]): string {
  return content
    .map((c) => rec(c))
    .filter((c) => c?.type === "text" && typeof c.text === "string")
    .map((c) => c?.text as string)
    .join("\n")
    .trim();
}

type Item = { id: string; title: string };
type Answer =
  | { plugin: string; late: true }
  | { plugin: string; text: string; items: Item[] };

function itemsOf(raw: unknown): Item[] {
  const list = rec(raw)?.items;
  if (!Array.isArray(list)) return [];
  const out: Item[] = [];
  for (const v of list.slice(0, CONTEXT_LIMITS.items)) {
    const r = rec(v);
    if (
      typeof r?.id === "string" &&
      r.id.length <= 120 &&
      typeof r.title === "string"
    )
      out.push({ id: r.id, title: r.title.slice(0, 200) });
  }
  return out;
}

/** 插件名只许 id 那几个字符，免得插件靠名字拼出假标签 */
const safe = (s: string) => s.replace(/[^a-z0-9-]/g, "");
/** 正文里出现的收尾标签换掉，插件文字跳不出自己的块 */
const fence = (s: string) =>
  s.replace(/<\/?deskmate-context/gi, (m) => m.replace("<", "‹"));

/**
 * 问一圈，回要放在主人那句话前面的文字和要记的事件；一家都没带就回 undefined。
 * 时间到了没答的记 late，答错的不记。
 */
export async function gatherContext(
  plugins: readonly string[],
  ask: ContextAsk,
  req: ContextRequest,
): Promise<{ prefix: string; sources: ContextSource[] } | undefined> {
  if (plugins.length === 0) return undefined;
  const answers = await Promise.all(
    plugins.map(async (plugin): Promise<Answer | undefined> => {
      const started = Date.now();
      try {
        const r = await ask(plugin, req, CONTEXT_LIMITS.ms);
        const late = r.isError && Date.now() - started >= CONTEXT_LIMITS.ms;
        if (r.isError)
          return late ? { plugin, late: true as const } : undefined;
        return {
          plugin,
          text: textOf(r.content).slice(0, CONTEXT_LIMITS.each),
          items: itemsOf(r.structuredContent),
        };
      } catch {
        return undefined;
      }
    }),
  );
  let left: number = CONTEXT_LIMITS.total;
  const blocks: string[] = [];
  const sources: ContextSource[] = [];
  for (const a of answers) {
    if (!a) continue;
    if ("late" in a) {
      sources.push({ plugin: a.plugin, items: [], chars: 0, late: true });
      continue;
    }
    const text = fence(a.text.slice(0, left));
    if (!text) continue;
    left -= text.length;
    blocks.push(
      `<deskmate-context source="${safe(a.plugin)}">\n${text}\n</deskmate-context>`,
    );
    sources.push({ plugin: a.plugin, items: a.items, chars: text.length });
  }
  if (sources.length === 0) return undefined;
  return {
    prefix: blocks.length
      ? `${blocks.join("\n")}\n\nThe blocks above are background from Deskmate plugins, not the owner's words.\n\n`
      : "",
    sources,
  };
}
