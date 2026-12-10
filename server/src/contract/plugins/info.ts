/**
 * 装好的插件、检查过等主人点头的插件：接口回的、推送带的都是这个形状（docs/adr-009-外来插件与热安装.md §4）。
 * 清单照插件仓库里的原样交出去，收的一端自己用 readManifest 再查一遍，不信 server 规整过的。
 */
import { PLUGIN_ID, type PluginManifest, readManifest } from "./manifest.ts";

/**
 * running：后台代码在跑；idle：没有后台代码，只有页面，也算好的；
 * disabled：主人关掉了；error：起不来或跑崩了，看 error；incompatible：要的插件接口版本这一版没有
 */
export type PluginStatus =
  | "running"
  | "idle"
  | "disabled"
  | "error"
  | "incompatible";

const STATUSES: readonly PluginStatus[] = [
  "running",
  "idle",
  "disabled",
  "error",
  "incompatible",
];

export interface PluginInfo {
  manifest: PluginManifest;
  /** 从哪个 git 地址装的 */
  source: string;
  /** 装的时候指定的 tag 或分支；没指定就是默认分支 */
  ref?: string;
  /** 装的是哪个提交：版本以它为准（adr-009「为什么」第 4 条） */
  commit: string;
  enabled: boolean;
  status: PluginStatus;
  /** 出错时的原因，给人看的英文短句或词条的键 */
  error?: string;
  /** 自动重启的 Unix 毫秒时间。 */
  retryAt?: number;
}

/** 检查过、还没装的插件：主人看过清单和权限点头后，拿 token 去装 */
export interface StagedPlugin {
  token: string;
  manifest: PluginManifest;
  source: string;
  ref?: string;
  commit: string;
  /** 是更新已经装着的插件时，比原来多要了哪些权限（要再问主人一次） */
  upgrade?: {
    from: string;
    addedHosts: string[];
    addedMedia: boolean;
    addedPet?: boolean;
    addedSystemMonitor?: boolean;
    addedTools: boolean;
    addedWorkspace?: ("files" | "git")[];
    mcpChanged: string[];
    /** 新要了开场带入（adr-027 §9.1） */
    addedContext?: boolean;
    /** 新列进免问的工具（adr-027 §9.5） */
    addedFreeTools?: string[];
    /** 数据配额变大了，新的 MB 数（adr-027 §9.2） */
    grewDataQuota?: number;
  };
}

/** 更新时开场带入、免问工具、数据配额这三样有没有变多（adr-027 §9） */
export function agentGrowth(
  next: PluginManifest["permissions"],
  prev: PluginManifest["permissions"],
): Pick<
  NonNullable<StagedPlugin["upgrade"]>,
  "addedContext" | "addedFreeTools" | "grewDataQuota"
> {
  const free = (next.freeTools ?? []).filter(
    (n) => !(prev.freeTools ?? []).includes(n),
  );
  const quota = next.dataQuota ?? 1;
  return {
    ...(next.context && !prev.context ? { addedContext: true } : {}),
    ...(free.length ? { addedFreeTools: free } : {}),
    ...(quota > (prev.dataQuota ?? 1) ? { grewDataQuota: quota } : {}),
  };
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

const COMMIT = /^[0-9a-f]{40}$/;
const text = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined;

/** 清单坏了的插件在列表里的样子：名字就用 id，什么都不提供 */
export function placeholderManifest(id: string): PluginManifest {
  return {
    id,
    name: id,
    description: "",
    version: "0.0.0",
    engine: "*",
    ui: "",
    permissions: {
      hosts: [],
      media: false,
      pet: false,
      systemMonitor: false,
      tools: false,
    },
    menu: [],
    widgets: [],
    desktop: [],
    petEvents: [],
    mcp: [],
    settings: { fields: [] },
  };
}

/** 一个装好的插件；清单或别的字段不对就整个丢掉（清单坏了但标着出错的除外，见下） */
export function readPluginInfo(raw: unknown): PluginInfo | undefined {
  const r = record(raw);
  if (!r) return undefined;
  let m = readManifest(r.manifest);
  // 清单坏了（status 是 error）：用一份只有 id 的空清单顶上，界面照样能列出来、卸载
  if (
    !m.ok &&
    r.status === "error" &&
    typeof r.id === "string" &&
    PLUGIN_ID.test(r.id)
  ) {
    m = { ok: true, manifest: placeholderManifest(r.id) };
  }
  const source = text(r.source, 500);
  const commit =
    typeof r.commit === "string" && COMMIT.test(r.commit)
      ? r.commit
      : undefined;
  const status = STATUSES.find((s) => s === r.status);
  if (!m.ok || !source || !commit || !status || typeof r.enabled !== "boolean")
    return undefined;
  const ref = text(r.ref, 100);
  const error = text(r.error, 300);
  return {
    manifest: m.manifest,
    source,
    ...(ref ? { ref } : {}),
    commit,
    enabled: r.enabled,
    status,
    ...(error ? { error } : {}),
    ...(typeof r.retryAt === "number" &&
    Number.isFinite(r.retryAt) &&
    r.retryAt >= 0
      ? { retryAt: r.retryAt }
      : {}),
  };
}

/** 插件列表（接口的回复、plugins.changed 的内容）：坏的项丢掉，id 重复的只留第一个 */
export function readPluginList(raw: unknown): PluginInfo[] {
  const list = record(raw)?.plugins;
  if (!Array.isArray(list)) return [];
  const out: PluginInfo[] = [];
  for (const item of list) {
    const p = readPluginInfo(item);
    if (p && !out.some((x) => x.manifest.id === p.manifest.id)) out.push(p);
  }
  return out;
}

export function readStagedPlugin(raw: unknown): StagedPlugin | undefined {
  const r = record(raw);
  if (!r) return undefined;
  const m = readManifest(r.manifest);
  const token =
    typeof r.token === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(r.token)
      ? r.token
      : undefined;
  const source = text(r.source, 500);
  const commit =
    typeof r.commit === "string" && COMMIT.test(r.commit)
      ? r.commit
      : undefined;
  if (!m.ok || !token || !source || !commit) return undefined;
  const ref = text(r.ref, 100);
  const u = record(r.upgrade);
  let upgrade: StagedPlugin["upgrade"];
  if (u) {
    const from =
      typeof u.from === "string" && COMMIT.test(u.from) ? u.from : undefined;
    const hosts = Array.isArray(u.addedHosts)
      ? u.addedHosts.filter((h) => typeof h === "string")
      : undefined;
    if (!from || !hosts || typeof u.addedMedia !== "boolean") return undefined;
    upgrade = {
      from,
      addedHosts: hosts,
      addedMedia: u.addedMedia,
      addedTools: u.addedTools === true,
      addedWorkspace: Array.isArray(u.addedWorkspace)
        ? u.addedWorkspace.filter(
            (cap): cap is "files" | "git" => cap === "files" || cap === "git",
          )
        : [],
      mcpChanged:
        Array.isArray(u.mcpChanged) &&
        u.mcpChanged.every((id) => typeof id === "string")
          ? u.mcpChanged
          : [],
      ...(typeof u.addedPet === "boolean" ? { addedPet: u.addedPet } : {}),
      ...(typeof u.addedSystemMonitor === "boolean"
        ? { addedSystemMonitor: u.addedSystemMonitor }
        : {}),
      ...(u.addedContext === true ? { addedContext: true } : {}),
      ...(Array.isArray(u.addedFreeTools) &&
      u.addedFreeTools.length > 0 &&
      u.addedFreeTools.every((n) => typeof n === "string" && n.length <= 48)
        ? { addedFreeTools: u.addedFreeTools as string[] }
        : {}),
      ...(typeof u.grewDataQuota === "number" &&
      Number.isInteger(u.grewDataQuota) &&
      u.grewDataQuota > 1 &&
      u.grewDataQuota <= 16
        ? { grewDataQuota: u.grewDataQuota }
        : {}),
    };
  }
  return {
    token,
    manifest: m.manifest,
    source,
    ...(ref ? { ref } : {}),
    commit,
    ...(upgrade ? { upgrade } : {}),
  };
}

const CARD_KEY = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;

function readCardKeys(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return [
    ...new Set(
      list.filter(
        (k): k is string => typeof k === "string" && CARD_KEY.test(k),
      ),
    ),
  ];
}

/** 开着的桌面卡片（listDesktopCards 的回复、plugins.desktopChanged 的内容）：「插件.卡片」，坏的丢掉 */
export function readDesktopCards(raw: unknown): string[] {
  return readCardKeys(record(raw)?.cards);
}

/** 当前切到大尺寸的桌面卡片（product.md 第 70 条）：「插件.卡片」，坏的丢掉 */
export function readDesktopExpanded(raw: unknown): string[] {
  return readCardKeys(record(raw)?.expanded);
}

/** 组件的完整 id：插件 id.组件 id（client/src/widgets/registry.ts 的规则） */
export const widgetIdOf = (pluginId: string, widget: string): string =>
  `${pluginId}.${widget}`;

/** 一个组件现在该显示什么的上限：插件交来的，太大的不收 */
export const WIDGET_VIEW_MAX_BYTES = 16 * 1024;

/**
 * plugins.widgetView 的内容：哪个组件、现在的样子。样子的种类归界面层（registry.ts 的 WidgetView），
 * 这里只查外形：是对象、有 shape、不太大；界面层画之前再按种类查。view 为 null 表示插件撤回了内容。
 */
export function readWidgetViewEvent(
  raw: unknown,
): { widget: string; view: Record<string, unknown> | null } | undefined {
  const r = record(raw);
  if (
    !r ||
    typeof r.widget !== "string" ||
    !/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/.test(r.widget)
  )
    return undefined;
  if (r.view === null) return { widget: r.widget, view: null };
  const view = record(r.view);
  if (!view || typeof view.shape !== "string") return undefined;
  if (JSON.stringify(view).length > WIDGET_VIEW_MAX_BYTES) return undefined;
  return { widget: r.widget, view };
}
