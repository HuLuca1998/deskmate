/**
 * 插件清单里的 permissions 一节：类型和收的一端的检查（adr-009 §3）。从 manifest.ts 拆出来，manifest.ts 照旧转出。
 * 新加的三样（插件接口 1.11，adr-027 §9）：context 开场带入、freeTools 装时免问、dataQuota 数据配额。
 * alwaysAsk（插件接口 2.2，adr-032 §3.1）：插件要求永远每次问主人的工具，主人也设不成「直接用」。
 */

export interface PluginPermissions {
  /** 用 ctx.tools 给 agent 提供工具（插件接口 1.5，adr-016） */
  tools: boolean;
  /** 对话开头给 agent 一段文字（插件接口 1.11，adr-027 §9.1）；要有后台 */
  context?: true;
  /** 装时免问的工具名：agent 调它们不再问主人（adr-027 §9.5）；要先有 tools */
  freeTools?: string[];
  /** 永远每次问的工具名：权限卡不给「总是允许」，管理器里也设不成「直接用」（adr-032 §3.1）；要先有 tools，不能和 freeTools 重叠 */
  alwaysAsk?: string[];
  /** ctx.data 的上限，单位 MB，2～16；不写是 1 MB（adr-027 §9.2） */
  dataQuota?: number;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export const MAX_DATA_QUOTA_MB = 16;
const TOOL_NAME = /^[a-z][a-z0-9_]{0,47}$/;

/** 一列工具名（freeTools、alwaysAsk）：没声明 tools 的不许写；名字不合法、超过 32 个都算错 */
function readToolNames(
  raw: unknown,
  tools: boolean,
  errors: string[],
  field: string,
): string[] {
  if (raw === undefined) return [];
  if (
    !tools ||
    !Array.isArray(raw) ||
    raw.length > 32 ||
    !raw.every((n) => typeof n === "string" && TOOL_NAME.test(n))
  ) {
    errors.push(`permissions.${field}`);
    return [];
  }
  return [...new Set(raw as string[])];
}

export function readPermissions(
  raw: unknown,
  errors: string[],
): PluginPermissions {
  const r = raw === undefined ? {} : record(raw);
  if (!r) {
    errors.push("permissions");
    return { tools: false };
  }
  for (const key of ["hosts", "media", "systemMonitor", "workspace"]) {
    if (Object.hasOwn(r, key)) errors.push(`permissions.${key}`);
  }
  if (r.tools !== undefined && typeof r.tools !== "boolean")
    errors.push("permissions.tools");
  if (r.context !== undefined && typeof r.context !== "boolean")
    errors.push("permissions.context");
  const freeTools = readToolNames(
    r.freeTools,
    r.tools === true,
    errors,
    "freeTools",
  );
  const alwaysAsk = readToolNames(
    r.alwaysAsk,
    r.tools === true,
    errors,
    "alwaysAsk",
  );
  // 同一个工具既免问又永远问，说不通
  if (alwaysAsk.some((n) => freeTools.includes(n)))
    errors.push("permissions.alwaysAsk");
  if (
    r.dataQuota !== undefined &&
    (typeof r.dataQuota !== "number" ||
      !Number.isInteger(r.dataQuota) ||
      r.dataQuota < 1 ||
      r.dataQuota > MAX_DATA_QUOTA_MB)
  )
    errors.push("permissions.dataQuota");
  return {
    ...(r.context === true ? { context: true as const } : {}),
    ...(freeTools.length ? { freeTools } : {}),
    ...(alwaysAsk.length ? { alwaysAsk } : {}),
    ...(typeof r.dataQuota === "number" &&
    Number.isInteger(r.dataQuota) &&
    r.dataQuota > 1 &&
    r.dataQuota <= MAX_DATA_QUOTA_MB
      ? { dataQuota: r.dataQuota }
      : {}),
    tools: r.tools === true,
  };
}
