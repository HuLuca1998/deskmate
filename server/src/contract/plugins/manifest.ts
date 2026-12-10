/**
 * 插件清单 deskmate-plugin.json（docs/adr-009-外来插件与热安装.md §2）。
 * 清单来自外人的 git 仓库，当 unknown 逐项检查（硬规矩 4）；不合格就不装，
 * 并把哪几项不合格列给主人看（errors 里是字段路径，界面层翻译成句子）。
 */

import { type McpEntry, readMcpEntry } from "../mcp.ts";
import { MAX_VIEWS, readView, type ViewEntry } from "../workbench.ts";
import {
  MAX_FIELDS,
  readField,
  readLabel,
  type SettingsField,
} from "./settings-fields.ts";
import { isVersionRange } from "./version.ts";

export const MANIFEST_FILE = "deskmate-plugin.json";

/** 插件 id：小写字母开头，小写字母、数字、连字符 */
export const PLUGIN_ID = /^[a-z][a-z0-9-]{1,31}$/;
/** 留给 app 自己的前缀：组件 id 是「插件 id.名字」，这些前缀已经有主（client/src/widgets/registry.ts） */
export const RESERVED_IDS: readonly string[] = [
  "system",
  "demo",
  "deskmate",
  "app",
  "plugin",
  "plugins",
];

/** 清单里每一项自己的 id（菜单项、组件、桌面卡片） */
const ITEM_ID = /^[a-z][a-z0-9-]{0,31}$/;
/** 仓库里的相对路径：不许 ..、不许绝对路径、不许反斜杠 */
const REL_PATH =
  /^(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9_][A-Za-z0-9_./-]{0,159}$/;
/** 能连的地址：只许 http、https、ws、wss，只写到主机和端口，主机可以带一个 *. 通配 */
const HOST =
  /^(https?|wss?):\/\/(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/;
/** 通配只许落在至少两段的域名上：*.music.126.net 可以，*.com 这种等于放开整个顶级域，不行 */
function hostOk(h: string): boolean {
  if (!HOST.test(h)) return false;
  const wild = /^[a-z]+:\/\/\*\.([^:/]+)/.exec(h);
  return !wild || (wild[1] ?? "").includes(".");
}
const ICON = /^[a-z][a-z0-9-]{0,31}$/;
const MAX_ITEMS = 16;
const MAX_HOSTS = 32;
/** 组件最多占几格：首页整页是 21 × 13（client/src/panels/home/grid.ts），界面层登记时再按真格子查一遍 */
const MAX_CELLS = { w: 21, h: 13 };
/**
 * 桌面卡片的像素范围：卡片置顶、接收点击，太大就能盖住别的应用吞掉点击（docs/rules/05-electron.md §2，
 * Fable 审查第 3 条）。640×360 够放两行大字歌词加控件，又挡不住一整块屏幕
 */
const DESKTOP = { minW: 160, maxW: 640, minH: 80, maxH: 360 };
/** 桌面卡片的放大档（product.md 第 70 条）：够放左封面右滚动歌词，仍挡不住整块屏幕 */
const DESKTOP_EXPANDED = { minW: 240, maxW: 960, minH: 160, maxH: 640 };

export type WidgetPlace = "home" | "island";

export interface MenuEntry {
  id: string;
  title: string;
  icon: string;
  /** ui 目录下的页面 */
  page: string;
}

export interface WidgetEntry {
  id: string;
  title: string;
  /** 写给模型看的：显示什么、什么时候值得放到前面（adr-004 §11） */
  description: string;
  sizes: { w: number; h: number }[];
  places: WidgetPlace[];
  /** 有页面的是页面组件：只能放首页（adr-009 §5） */
  page?: string;
}

export interface DesktopExpanded {
  width: number;
  height: number;
  /** 可选：大窗口换另一张页面；不填沿用小卡片的页面 */
  page?: string;
}

export interface DesktopEntry {
  id: string;
  title: string;
  page: string;
  width: number;
  height: number;
  /** 可选的大尺寸（product.md 第 70 条）：声明后卡片支持小卡片 / 大窗口一键切换 */
  expanded?: DesktopExpanded;
}

export interface PetEventEntry {
  id: string;
  label: string;
  description?: string;
  default: boolean;
}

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
}

export interface PluginManifest {
  id: string;
  name: string;
  description: string;
  version: string;
  /** 要求的插件接口版本 */
  engine: string;
  /** 后台代码：仓库里打包好的单个文件；没有就是只有页面的插件 */
  main?: string;
  /** 页面所在的目录，菜单页、组件页、桌面卡片、设置页的路径都相对它 */
  ui: string;
  permissions: PluginPermissions;
  menu: MenuEntry[];
  opens?: {
    kind: "file" | "diff" | "gitDiff" | "commit" | "branch";
    exts?: string[];
    /** 由哪个菜单页处理（插件接口 1.8）；不写是第一个菜单项 */
    menu?: string;
    /** 在对话的工作台里由哪个视图处理（插件接口 1.9，adr-023）；不写只走菜单页 */
    view?: string;
  }[];
  launcher?: MenuEntry[];
  /** 对话工作台里的工具视图（插件接口 1.9，adr-023） */
  views?: ViewEntry[];
  widgets: WidgetEntry[];
  desktop: DesktopEntry[];
  petEvents: PetEventEntry[];
  /** 要内核替它启动或连接的 MCP 服务（插件接口 1.5，adr-016 §2）；安装审批卡原样显示 */
  mcp: McpEntry[];
  settings: { fields: SettingsField[]; page?: string };
}

/** 插件页面的地址：清单里的页面路径都相对 ui 目录，主进程按仓库根发文件（plugins/files.ts） */
export function pageUrl(
  m: Pick<PluginManifest, "id" | "ui">,
  page: string,
): string {
  return `deskmate-plugin://${m.id}/${m.ui ? `${m.ui}/` : ""}${page}`;
}

export type ManifestResult =
  | { ok: true; manifest: PluginManifest }
  | { ok: false; errors: string[] };

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

const relPath = (v: unknown, ext?: string): string | undefined =>
  typeof v === "string" && REL_PATH.test(v) && (!ext || v.endsWith(ext))
    ? v
    : undefined;

const int = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max
    ? v
    : undefined;

/** 一组带 id 的项：逐项读，坏的记下路径；id 重复也算坏 */
function readList<T extends { id: string }>(
  raw: unknown,
  path: string,
  errors: string[],
  readItem: (r: Record<string, unknown>) => T | undefined,
): T[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_ITEMS) {
    errors.push(path);
    return [];
  }
  const out: T[] = [];
  raw.forEach((item, i) => {
    const r = record(item);
    const got =
      r && typeof r.id === "string" && ITEM_ID.test(r.id)
        ? readItem(r)
        : undefined;
    if (!got || out.some((x) => x.id === got.id)) errors.push(`${path}.${i}`);
    else out.push(got);
  });
  return out;
}

function readMenu(r: Record<string, unknown>): MenuEntry | undefined {
  const title = readLabel(r.title, 24);
  const page = relPath(r.page, ".html");
  const icon =
    typeof r.icon === "string" && ICON.test(r.icon) ? r.icon : "puzzle";
  return title && page ? { id: r.id as string, title, icon, page } : undefined;
}

function readWidget(r: Record<string, unknown>): WidgetEntry | undefined {
  const title = readLabel(r.title, 24);
  const description = readLabel(r.description, 300);
  if (!title || !description || !Array.isArray(r.sizes) || r.sizes.length === 0)
    return undefined;
  const sizes: { w: number; h: number }[] = [];
  for (const s of r.sizes) {
    const w = Array.isArray(s) ? int(s[0], 1, MAX_CELLS.w) : undefined;
    const h = Array.isArray(s) ? int(s[1], 1, MAX_CELLS.h) : undefined;
    if (
      w === undefined ||
      h === undefined ||
      sizes.some((x) => x.w === w && x.h === h)
    )
      return undefined;
    sizes.push({ w, h });
  }
  let page: string | undefined;
  if (r.page !== undefined) {
    page = relPath(r.page, ".html");
    if (!page) return undefined;
  }
  let places: WidgetPlace[] = ["home", "island"];
  if (r.places !== undefined) {
    if (!Array.isArray(r.places) || r.places.length === 0) return undefined;
    if (r.places.some((p) => p !== "home" && p !== "island")) return undefined;
    places = [...new Set(r.places as WidgetPlace[])];
  }
  // 页面组件上不了灵动岛：岛上的玻璃要按格子画，插件的页面画不了（adr-009 §5）
  if (page) places = places.filter((p) => p === "home");
  if (places.length === 0) return undefined;
  return {
    id: r.id as string,
    title,
    description,
    sizes,
    places,
    ...(page ? { page } : {}),
  };
}

function readDesktop(r: Record<string, unknown>): DesktopEntry | undefined {
  const title = readLabel(r.title, 24);
  const page = relPath(r.page, ".html");
  const width = int(r.width, DESKTOP.minW, DESKTOP.maxW);
  const height = int(r.height, DESKTOP.minH, DESKTOP.maxH);
  if (!title || !page || !width || !height) return undefined;
  let expanded: DesktopExpanded | undefined;
  if (r.expanded !== undefined) {
    const er = record(r.expanded);
    const ew = er
      ? int(er.width, DESKTOP_EXPANDED.minW, DESKTOP_EXPANDED.maxW)
      : undefined;
    const eh = er
      ? int(er.height, DESKTOP_EXPANDED.minH, DESKTOP_EXPANDED.maxH)
      : undefined;
    const ep = er?.page === undefined ? undefined : relPath(er.page, ".html");
    if (!er || !ew || !eh || (er.page !== undefined && !ep)) return undefined;
    expanded = { width: ew, height: eh, ...(ep ? { page: ep } : {}) };
  }
  return {
    id: r.id as string,
    title,
    page,
    width,
    height,
    ...(expanded ? { expanded } : {}),
  };
}

function readPetEvent(r: Record<string, unknown>): PetEventEntry | undefined {
  const label = readLabel(r.label, 24);
  if (!label) return undefined;
  let description: string | undefined;
  if (r.description !== undefined) {
    description = readLabel(r.description, 120);
    if (!description) return undefined;
  }
  if (r.default !== undefined && typeof r.default !== "boolean")
    return undefined;
  return {
    id: r.id as string,
    label,
    ...(description ? { description } : {}),
    default: r.default !== false,
  };
}

function readPermissions(raw: unknown, errors: string[]): PluginPermissions {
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
    hosts: [...new Set(hosts)],
    media: r.media === true,
    pet: r.pet === true,
    systemMonitor: r.systemMonitor === true,
    tools: r.tools === true,
  };
}

function readSettings(
  raw: unknown,
  errors: string[],
): PluginManifest["settings"] {
  if (raw === undefined) return { fields: [] };
  const r = record(raw);
  if (!r) {
    errors.push("contributes.settings");
    return { fields: [] };
  }
  const fields: SettingsField[] = [];
  if (r.fields !== undefined) {
    if (!Array.isArray(r.fields) || r.fields.length > MAX_FIELDS)
      errors.push("contributes.settings.fields");
    else
      r.fields.forEach((f, i) => {
        const got = readField(f);
        if (!got || fields.some((x) => x.key === got.key))
          errors.push(`contributes.settings.fields.${i}`);
        else fields.push(got);
      });
  }
  let page: string | undefined;
  if (r.page !== undefined) {
    page = relPath(r.page, ".html");
    if (!page) errors.push("contributes.settings.page");
  }
  return { fields, ...(page ? { page } : {}) };
}

/** 读清单：合格的交出规整后的样子，不合格的列出每个坏字段 */
export function readManifest(raw: unknown): ManifestResult {
  const r = record(raw);
  if (!r) return { ok: false, errors: ["manifest"] };
  const errors: string[] = [];
  const id =
    typeof r.id === "string" &&
    PLUGIN_ID.test(r.id) &&
    !RESERVED_IDS.includes(r.id)
      ? r.id
      : undefined;
  if (!id) errors.push("id");
  const name = readLabel(r.name, 32);
  if (!name) errors.push("name");
  const description = readLabel(r.description, 200);
  if (!description) errors.push("description");
  const version =
    typeof r.version === "string" &&
    /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(r.version)
      ? r.version
      : undefined;
  if (!version) errors.push("version");
  const engines = record(r.engines);
  const engine =
    engines &&
    typeof engines.deskmate === "string" &&
    isVersionRange(engines.deskmate)
      ? engines.deskmate
      : undefined;
  if (!engine) errors.push("engines.deskmate");
  let main: string | undefined;
  if (r.main !== undefined) {
    main = relPath(r.main, ".js");
    if (!main) errors.push("main");
  }
  const ui = r.ui === undefined ? "" : relPath(r.ui);
  if (ui === undefined) errors.push("ui");
  const permissions = readPermissions(r.permissions, errors);
  if (permissions.tools && !main) errors.push("permissions.tools");
  const contributes = r.contributes === undefined ? {} : record(r.contributes);
  if (!contributes) errors.push("contributes");
  const c = contributes ?? {};
  const menu = readList(c.menu, "contributes.menu", errors, readMenu);
  const widgets = readList(
    c.widgets,
    "contributes.widgets",
    errors,
    readWidget,
  );
  const desktop = readList(
    c.desktop,
    "contributes.desktop",
    errors,
    readDesktop,
  );
  const petEvents = readList(
    c.petEvents,
    "contributes.petEvents",
    errors,
    readPetEvent,
  );
  const mcp = readList(c.mcp, "contributes.mcp", errors, readMcpEntry);
  const settings = readSettings(c.settings, errors);
  const launcher = readList(
    c.launcher,
    "contributes.launcher",
    errors,
    readMenu,
  );
  if (launcher.length > 4) errors.push("contributes.launcher");
  const views = readList(c.views, "contributes.views", errors, readView);
  // 会话插件只在对话界面里用（product.md 第 113 条）：不能再挂菜单页、组件、桌面卡片
  const appSide =
    menu.length + widgets.length + desktop.length + launcher.length;
  if (views.length > MAX_VIEWS || (views.length > 0 && appSide > 0))
    errors.push("contributes.views");
  const opens: NonNullable<PluginManifest["opens"]> = [];
  if (c.opens !== undefined) {
    if (!Array.isArray(c.opens) || c.opens.length > MAX_ITEMS)
      errors.push("contributes.opens");
    else
      for (const item of c.opens) {
        const o = record(item);
        if (
          !o ||
          typeof o.kind !== "string" ||
          !["file", "diff", "gitDiff", "commit", "branch"].includes(o.kind) ||
          (o.exts !== undefined &&
            (!Array.isArray(o.exts) ||
              o.exts.length > 50 ||
              !o.exts.every(
                (ext) =>
                  typeof ext === "string" &&
                  /^\.[a-z0-9][a-z0-9.-]*$/.test(ext),
              ))) ||
          (o.menu !== undefined && !menu.some((x) => x.id === o.menu)) ||
          (o.view !== undefined && !views.some((x) => x.id === o.view)) ||
          (views.length > 0 && o.view === undefined)
        ) {
          errors.push("contributes.opens");
        } else
          opens.push({
            kind: o.kind as (typeof opens)[number]["kind"],
            ...(o.exts ? { exts: o.exts as string[] } : {}),
            ...(o.menu ? { menu: o.menu as string } : {}),
            ...(o.view ? { view: o.view as string } : {}),
          });
      }
  }
  if (
    errors.length > 0 ||
    !id ||
    !name ||
    !description ||
    !version ||
    !engine ||
    ui === undefined
  ) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    manifest: {
      id,
      name,
      description,
      version,
      engine,
      ...(main ? { main } : {}),
      ui: ui.replace(/\/+$/, ""),
      permissions,
      menu,
      opens,
      launcher,
      ...(views.length > 0 ? { views } : {}),
      widgets,
      desktop,
      petEvents,
      mcp,
      settings,
    },
  };
}
