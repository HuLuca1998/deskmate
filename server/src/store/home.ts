import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PLUGIN_ID } from "../contract/plugins/manifest.ts";

/**
 * Deskmate 专属数据目录（docs/adr-014-专属数据目录与缓存隔离.md）：
 * 默认 ~/.deskmate/，可用环境变量 DESKMATE_HOME 覆盖；与 Chromium 内部缓存（Electron userData）彻底分离。
 */
export interface DeskmateHome {
  /** 根目录：~/.deskmate */
  readonly root: string;
  /** 应用级配置目录：config/ */
  readonly configDir: string;
  /** 插件根目录：plugins/ */
  readonly pluginsDir: string;
  /** 已装插件代码检出目录：plugins/installed/ */
  readonly pluginsInstalledDir: string;
  /** 每个插件独立的配置与业务数据目录：plugins/state/ */
  readonly pluginsStateDir: string;
  /** 可随时清空的缓存目录：cache/ */
  readonly cacheDir: string;
  /** 自动更新安装包缓存：cache/updates/ */
  readonly updatesCacheDir: string;
  /** 每个插件独立隔离的缓存目录：cache/plugins/ */
  readonly pluginsCacheDir: string;
  /** 后续业务持久化目录：data/ */
  readonly dataDir: string;
  /** 本机辅助工具目录：bin/ */
  readonly binDir: string;
  /** Deskmate 自己装的依赖（node、npm 包）：tools/（adr-018） */
  readonly toolsDir: string;
  /** 运行日志目录：logs/ */
  readonly logsDir: string;
  /** 运行态文件：runtime.json（0600，退出时删除） */
  readonly runtimeFile: string;
  /** 各应用配置文件的完整路径 */
  readonly files: {
    readonly settings: string;
    readonly dock: string;
    readonly placements: string;
    readonly discord: string;
    readonly pluginRegistry: string;
  };
}

/** 展开路径开头的 ~/，方便用户把 DESKMATE_HOME 写成 ~/.deskmate-dev */
function expandTilde(raw: string, homedir: string): string {
  if (raw === "~") return homedir;
  if (raw.startsWith("~/") || raw.startsWith("~\\")) {
    return path.join(homedir, raw.slice(2));
  }
  return raw;
}

/** 解析专属目录根路径：优先 DESKMATE_HOME，否则 ~/.deskmate */
export function resolveDeskmateHome(
  env: NodeJS.ProcessEnv = process.env,
  homedir: string = os.homedir(),
): string {
  const custom = env.DESKMATE_HOME?.trim();
  if (custom) return path.resolve(expandTilde(custom, homedir));
  return path.join(homedir, ".deskmate");
}

/** 构造专属目录结构对象（纯路径拼接，不触碰磁盘） */
export function createDeskmateHome(root: string): DeskmateHome {
  const resolved = path.resolve(root);
  const configDir = path.join(resolved, "config");
  const pluginsDir = path.join(resolved, "plugins");
  const cacheDir = path.join(resolved, "cache");
  return {
    root: resolved,
    configDir,
    pluginsDir,
    pluginsInstalledDir: path.join(pluginsDir, "installed"),
    pluginsStateDir: path.join(pluginsDir, "state"),
    cacheDir,
    updatesCacheDir: path.join(cacheDir, "updates"),
    pluginsCacheDir: path.join(cacheDir, "plugins"),
    dataDir: path.join(resolved, "data"),
    binDir: path.join(resolved, "bin"),
    toolsDir: path.join(resolved, "tools"),
    logsDir: path.join(resolved, "logs"),
    runtimeFile: path.join(resolved, "runtime.json"),
    files: {
      settings: path.join(configDir, "settings.json"),
      dock: path.join(configDir, "dock.json"),
      placements: path.join(configDir, "placements.json"),
      discord: path.join(configDir, "discord.json"),
      pluginRegistry: path.join(pluginsDir, "registry.json"),
    },
  };
}

/** 启动时确保专属目录及全部标准子目录存在；根目录仅本人可访问（0700） */
export function ensureHomeDirs(home: DeskmateHome): void {
  fs.mkdirSync(home.root, { recursive: true, mode: 0o700 });
  // mode 只在新建时管用：目录已经在了（日志、存盘先一步用默认权限建出来的，或者老版本留下的）要另收一次。
  // 不收的话同一台电脑上的其他账号能进来读对话、项目的密钥文件
  try {
    if ((fs.statSync(home.root).mode & 0o077) !== 0)
      fs.chmodSync(home.root, 0o700);
  } catch {
    // 改不了（不是自己的目录）：照常用，不为这个起不来
  }
  for (const dir of [
    home.configDir,
    home.pluginsDir,
    home.pluginsInstalledDir,
    home.pluginsStateDir,
    home.cacheDir,
    home.updatesCacheDir,
    home.pluginsCacheDir,
    home.dataDir,
    home.binDir,
    home.toolsDir,
    home.logsDir,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function assertPluginId(id: string): string {
  if (!PLUGIN_ID.test(id)) {
    throw new Error(`invalid plugin id for home path: ${id}`);
  }
  return id;
}

export function pluginInstallDir(home: DeskmateHome, id: string): string {
  return path.join(home.pluginsInstalledDir, assertPluginId(id));
}

export function pluginStateDir(home: DeskmateHome, id: string): string {
  return path.join(home.pluginsStateDir, assertPluginId(id));
}

export function pluginSettingFile(home: DeskmateHome, id: string): string {
  return path.join(pluginStateDir(home, id), "setting.json");
}

export function pluginDataFile(home: DeskmateHome, id: string): string {
  return path.join(pluginStateDir(home, id), "data.json");
}

export function pluginCacheDir(home: DeskmateHome, id: string): string {
  return path.join(home.pluginsCacheDir, assertPluginId(id));
}
