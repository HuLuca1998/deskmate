import { PLUGIN_ID } from "../../../server/src/contract/plugins/manifest.ts";

/**
 * 随 App 发布的插件市场注册清单（product.md 第 75 条）：
 * 数据放在同目录的 plugin-market.json，每次发版一起更新；
 * 读进来时当 unknown 逐项校验（硬规矩 4），不合法的条目静默丢弃。
 */

export interface MarketEntry {
  id: string;
  name: Record<string, string>;
  summary: Record<string, string>;
  repo: string;
  author: string;
  icon: string;
  tags: string[];
  ref?: string;
}

const HTTPS_REPO = /^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/.*)?$/;
const ICON_RE = /^[a-z][a-z0-9-]{0,31}$/;

function readLocalized(raw: unknown): Record<string, string> | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string" && v.trim().length > 0 && v.length <= 400) out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function readMarketRegistry(raw: unknown): MarketEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: MarketEntry[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    const id = typeof r.id === "string" && PLUGIN_ID.test(r.id) ? r.id : undefined;
    const name = readLocalized(r.name);
    const summary = readLocalized(r.summary);
    const repo = typeof r.repo === "string" && HTTPS_REPO.test(r.repo) ? r.repo : undefined;
    const author =
      typeof r.author === "string" && r.author.trim().length > 0 && r.author.length <= 64 ? r.author.trim() : undefined;
    const icon = typeof r.icon === "string" && ICON_RE.test(r.icon) ? r.icon : "puzzle";
    const tags = Array.isArray(r.tags)
      ? r.tags.filter((t): t is string => typeof t === "string" && t.trim().length > 0 && t.length <= 24).slice(0, 6)
      : [];
    const ref = typeof r.ref === "string" && r.ref.trim().length > 0 && r.ref.length <= 64 ? r.ref.trim() : undefined;
    if (!id || !name || !summary || !repo || !author) continue;
    if (out.some((x) => x.id === id)) continue;
    out.push({ id, name, summary, repo, author, icon, tags, ...(ref ? { ref } : {}) });
  }
  return out;
}

/** 按当前语言取插件市场文案，缺当前语言时退回英文或第一份可用文案 */
export function pickMarketText(map: Record<string, string>, locale: string): string {
  return map[locale] ?? map["en-US"] ?? map["zh-CN"] ?? Object.values(map)[0] ?? "";
}
