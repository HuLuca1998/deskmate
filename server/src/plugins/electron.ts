import { BrowserWindow, protocol, session } from "electron";
import type { PluginToolHub } from "../mcp/plugin-tools.ts";
import type { MediaService } from "../modules/media/service.ts";
import type { PetService } from "../modules/pet/service.ts";
import type { DesktopCards } from "../modules/plugins/desktop.ts";
import { settleWithin } from "../modules/plugins/restart.ts";
import type { PluginHosts, PluginService } from "../modules/plugins/service.ts";
import type { PluginState } from "../modules/plugins/state.ts";
import type { SystemMonitorService } from "../modules/system-monitor/service.ts";
import { servePluginFile, VIRTUAL_PREFIX } from "./files.ts";
import { API_PREFIX, handlePluginApi } from "./plugin-api.ts";

/**
 * 外来插件在 Electron 这一侧的三件事（docs/adr-009-外来插件与热安装.md §3 和补记）：
 * 注册 deskmate-plugin 协议、把请求分给文件或 __api、给每个有后台代码的插件开一个隐藏的沙箱窗口。
 */

export const PLUGIN_SCHEME = "deskmate-plugin";

/** 必须在 app ready 之前调：standard + secure 才有自己的来源、能用 fetch 和推送流（补记里实测过） */
export function registerPluginScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: PLUGIN_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
      },
    },
  ]);
}

/** app ready 之后调：按主机名认插件，没装、关着的一律 404 */
export function handlePluginProtocol(
  service: PluginService,
  state: PluginState,
  media?: MediaService,
  desktop?: DesktopCards,
  pet?: PetService,
  systemMonitor?: SystemMonitorService,
  tools?: PluginToolHub,
): void {
  protocol.handle(PLUGIN_SCHEME, async (req) => {
    const url = new URL(req.url);
    const id = url.hostname;
    const active = service.active(id);
    if (!active) return new Response("not found", { status: 404 });
    if (url.pathname.startsWith(API_PREFIX))
      return handlePluginApi(req, id, {
        service,
        state,
        ...(media ? { media } : {}),
        ...(desktop ? { desktop } : {}),
        ...(pet ? { pet } : {}),
        ...(systemMonitor ? { systemMonitor } : {}),
        ...(tools ? { tools } : {}),
      });
    return await servePluginFile(
      url,
      active.manifest,
      active.dir,
      undefined,
      active.commit,
    );
  });
}

const isPluginUrl = (url: string | undefined): boolean =>
  typeof url === "string" && url.startsWith(`${PLUGIN_SCHEME}:`);

/**
 * 插件不许要任何系统权限（Fable 审查第 1 条，2026-12-01）：Electron 默认批准所有权限请求，
 * 插件的页面是 secure 来源，不拦的话能直接调麦克风、摄像头、发系统通知、读剪贴板。
 * 只拦插件的来源，Deskmate 自己的页面照旧。app ready 之后调一次。
 */
export function guardPluginPermissions(): void {
  const s = session.defaultSession;
  s.setPermissionRequestHandler((wc, _permission, callback, details) => {
    callback(!isPluginUrl(details.requestingUrl) && !isPluginUrl(wc.getURL()));
  });
  s.setPermissionCheckHandler((wc, _permission, origin, details) => {
    return (
      !isPluginUrl(origin) &&
      !isPluginUrl(details.requestingUrl) &&
      !isPluginUrl(wc?.getURL())
    );
  });
}

/** 卸载插件时清掉它来源下浏览器自己存的东西（localStorage、IndexedDB……），免得绕过数据上限、卸了还在 */
export function clearPluginStorage(id: string): Promise<void> {
  return session.defaultSession.clearStorageData({
    origin: `${PLUGIN_SCHEME}://${id}`,
  });
}

/** 看门狗：多久问一次后台页面还活着没有，多久不回就算卡死 */
const WATCH_EVERY_MS = 10_000;
const WATCH_TIMEOUT_MS = 5_000;

/**
 * 每个插件一个隐藏窗口，就是它的沙箱进程：没有 preload、没有 Node，只能经自己来源下的 __api 调宿主。
 * 停用、卸载、更新都是关掉这个窗口，插件起的定时器和连接跟着进程一起没了。
 */
export function pluginHosts(
  log: (line: string) => void,
): PluginHosts & { all(): BrowserWindow[] } {
  const wins = new Map<string, { win: BrowserWindow; timer: NodeJS.Timeout }>();

  async function stop(
    id: string,
    opts?: { graceful?: boolean },
  ): Promise<void> {
    const got = wins.get(id);
    if (!got) return;
    wins.delete(id);
    clearInterval(got.timer);
    if (opts?.graceful !== false && !got.win.isDestroyed())
      await settleWithin(() =>
        got.win.webContents.executeJavaScript(
          "globalThis.__deskmateDispose?.()",
        ),
      );
    if (!got.win.isDestroyed()) got.win.destroy();
  }

  return {
    start(id, onGone) {
      void stop(id, { graceful: false });
      const win = new BrowserWindow({
        show: false,
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          backgroundThrottling: false,
        },
      });
      let done = false;
      let misses = 0;
      const gone = (reason: string): void => {
        if (done || wins.get(id)?.win !== win) return;
        done = true;
        void stop(id, { graceful: false });
        onGone(reason);
      };
      // 跳到别的插件的页面就等于换了一个插件在跑：一律不许（补记）
      win.webContents.on("will-navigate", (e) => e.preventDefault());
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("render-process-gone", (_e, d) =>
        gone(`process gone: ${d.reason}`),
      );
      // 宿主页面自己 window.close()：当作停了
      win.on("closed", () => gone("host window closed"));
      win.webContents.on("did-fail-load", (_e, code, desc) =>
        gone(`load failed: ${code} ${desc}`),
      );
      win.webContents.on("console-message", (e) => {
        if (e.level === "error" || e.level === "warning")
          log(`[plugin ${id}] ${e.message}`);
      });
      const timer = setInterval(() => {
        if (win.isDestroyed()) return;
        const timeout = new Promise<"timeout">((r) =>
          setTimeout(() => r("timeout"), WATCH_TIMEOUT_MS),
        );
        void Promise.race([
          win.webContents.executeJavaScript("1").then(() => "ok" as const),
          timeout,
        ]).then(
          (got) => {
            // 连着两次不回才算卡死：一次可能只是正在做一段长计算（比如解析大歌词）
            misses = got === "timeout" ? misses + 1 : 0;
            if (misses >= 2) gone("not responding");
          },
          () => {
            // 页面正在换（刚停掉）时执行失败：不算卡死
          },
        );
      }, WATCH_EVERY_MS);
      wins.set(id, { win, timer });
      void win.loadURL(`${PLUGIN_SCHEME}://${id}${VIRTUAL_PREFIX}host.html`);
    },
    stop,
    all: () =>
      [...wins.values()].map((w) => w.win).filter((w) => !w.isDestroyed()),
  };
}
