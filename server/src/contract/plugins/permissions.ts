/**
 * 插件清单里的 permissions 一节：类型和收的一端的检查（adr-009 §3）。从 manifest.ts 拆出来，manifest.ts 照旧转出。
 * 新加的三样（插件接口 1.11，adr-027 §9）：context 开场带入、freeTools 装时免问、dataQuota 数据配额。
 */

/** 能连的地址：只许 http、https、ws、wss，只写到主机和端口，主机可以带一个 *. 通配 */
const HOST =
  /^(https?|wss?):\/\/(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/;
/** 通配只许落在至少两段的域名上：*.music.126.net 可以，*.com 这种等于放开整个顶级域，不行 */
function hostOk(h: string): boolean {
  if (!HOST.test(h)) return false;
  const wild = /^[a-z]+:\/\/\*\.([^:/]+)/.exec(h);
  return !wild || (wild[1] ?? "").includes(".");
}
const MAX_HOSTS = 32;

export interface PluginPermissions {
  /** 能连的地址（CSP connect-src，也是 ctx.http 的地址表） */
  hosts: string[];
  /** 读正在播放、控制播放（adr-010 §3） */
  media: boolean;
  /** 联动灵动岛宠物（adr-013 §2） */
  pet: boolean;
  /** 只读采集本机系统资源快照（CPU/GPU/内存/磁盘/网络/电池/Top 进程，adr-015） */
  systemMonitor: boolean;
  /** 用 ctx.tools 给 agent 提供工具（插件接口 1.5，adr-016） */
  tools: boolean;
  /** 按项目另行授权的能力：读文件、读 Git；gitWrite 是更新、推送这类写操作（插件接口 1.10，adr-025） */
  workspace?: { files?: "read"; git?: "read"; gitWrite?: true };
  /** 对话开头给 agent 一段文字（插件接口 1.11，adr-027 §9.1）；要有后台 */
  context?: true;
  /** 装时免问的工具名：agent 调它们不再问主人（adr-027 §9.5）；要先有 tools */
  freeTools?: string[];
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

/** 免问的工具名：没声明 tools 的不许写；名字不合法、超过 32 个都算错 */
function readFreeTools(
  raw: unknown,
  tools: boolean,
  errors: string[],
): string[] {
  if (raw === undefined) return [];
  if (
    !tools ||
    !Array.isArray(raw) ||
    raw.length > 32 ||
    !raw.every((n) => typeof n === "string" && TOOL_NAME.test(n))
  ) {
    errors.push("permissions.freeTools");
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
    return {
      hosts: [],
      media: false,
      pet: false,
      systemMonitor: false,
      tools: false,
    };
  }
  const hosts: string[] = [];
  if (r.hosts !== undefined) {
    if (!Array.isArray(r.hosts) || r.hosts.length > MAX_HOSTS)
      errors.push("permissions.hosts");
    else
      r.hosts.forEach((h, i) => {
        if (typeof h === "string" && hostOk(h.toLowerCase()))
          hosts.push(h.toLowerCase());
        else errors.push(`permissions.hosts.${i}`);
      });
  }
  if (r.media !== undefined && typeof r.media !== "boolean")
    errors.push("permissions.media");
  if (r.pet !== undefined && typeof r.pet !== "boolean")
    errors.push("permissions.pet");
  if (r.systemMonitor !== undefined && typeof r.systemMonitor !== "boolean")
    errors.push("permissions.systemMonitor");
  if (r.tools !== undefined && typeof r.tools !== "boolean")
    errors.push("permissions.tools");
  if (r.context !== undefined && typeof r.context !== "boolean")
    errors.push("permissions.context");
  const freeTools = readFreeTools(r.freeTools, r.tools === true, errors);
  if (
    r.dataQuota !== undefined &&
    (typeof r.dataQuota !== "number" ||
      !Number.isInteger(r.dataQuota) ||
      r.dataQuota < 1 ||
      r.dataQuota > MAX_DATA_QUOTA_MB)
  )
    errors.push("permissions.dataQuota");
  const workspace = r.workspace === undefined ? undefined : record(r.workspace);
  if (
    r.workspace !== undefined &&
    (!workspace ||
      [workspace.files, workspace.git].some(
        (v) => v !== undefined && v !== "read",
      ) ||
      (workspace.gitWrite !== undefined && workspace.gitWrite !== true) ||
      // 没有读 Git 的不给写
      (workspace.gitWrite === true && workspace.git !== "read"))
  )
    errors.push("permissions.workspace");
  return {
    ...(workspace && (workspace.files || workspace.git)
      ? {
          workspace: {
            ...(workspace.files === "read" ? { files: "read" as const } : {}),
            ...(workspace.git === "read" ? { git: "read" as const } : {}),
            ...(workspace.gitWrite === true ? { gitWrite: true as const } : {}),
          },
        }
      : {}),
    ...(r.context === true ? { context: true as const } : {}),
    ...(freeTools.length ? { freeTools } : {}),
    ...(typeof r.dataQuota === "number" &&
    Number.isInteger(r.dataQuota) &&
    r.dataQuota > 1 &&
    r.dataQuota <= MAX_DATA_QUOTA_MB
      ? { dataQuota: r.dataQuota }
      : {}),
    hosts: [...new Set(hosts)],
    media: r.media === true,
    pet: r.pet === true,
    systemMonitor: r.systemMonitor === true,
    tools: r.tools === true,
  };
}
