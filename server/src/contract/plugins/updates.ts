/**
 * 已装插件有没有新版本（product.md 第 103 条）：宿主只问远端最新提交号，和装着的比。
 * 收的一端逐项检查，坏的丢掉（硬规矩 4）。
 */
import { PLUGIN_ID } from "./manifest.ts";

export interface PluginUpdateCheck {
  id: string;
  /** 装着的提交 */
  commit: string;
  /** 远端最新的提交；没查到（断网、仓库没了、超时）时没有 */
  latest?: string;
  /** latest 和装着的不一样 */
  hasUpdate: boolean;
  /** 没查到的原因，给人看的英文短句 */
  error?: string;
}

const SHA = /^[0-9a-f]{40}$/;

export function readPluginUpdates(raw: unknown): PluginUpdateCheck[] {
  if (!Array.isArray(raw)) return [];
  const out: PluginUpdateCheck[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null || Array.isArray(item))
      continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string" || !PLUGIN_ID.test(r.id)) continue;
    if (typeof r.commit !== "string" || !SHA.test(r.commit)) continue;
    const latest =
      typeof r.latest === "string" && SHA.test(r.latest) ? r.latest : undefined;
    const error =
      typeof r.error === "string" ? r.error.slice(0, 200) : undefined;
    if (out.some((x) => x.id === r.id)) continue;
    out.push({
      id: r.id,
      commit: r.commit,
      ...(latest ? { latest } : {}),
      hasUpdate: latest !== undefined && latest !== r.commit,
      ...(error ? { error } : {}),
    });
  }
  return out;
}
