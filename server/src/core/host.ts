import type { Launch } from "../chat/acp/process.ts";
import type { Settings } from "../contract/settings.ts";
import type { EventHub } from "../http/events-hub.ts";
import type { EnvironmentService } from "../modules/environment/service.ts";
import type { Vault } from "../modules/mcp/secrets.ts";
import type { PermissionSystem } from "../modules/permissions/service.ts";
import type { CardWindows } from "../modules/plugins/desktop.ts";
import type { PluginServiceDeps } from "../modules/plugins/service.ts";
import type { BuildInfo } from "../modules/update/build-info.ts";
import type { GitRunner } from "../plugins/git.ts";
import type { PortPlan } from "../store/runtime-mode.ts";
import type { DesktopFactory } from "./desktop.ts";

/**
 * core 要外面交进来的东西（adr-030 §3）。纯 Node 入口（serve.ts）只给必填的几样；
 * Electron 外壳另给桌面、钥匙串、系统权限、选文件夹框。core 自己不 import electron（make check 拦）。
 */
export interface CoreHost {
  /** app 的版本 */
  version: string;
  /** 打包信息（build-info.json）：是不是打包版、发布仓库 */
  build: BuildInfo;
  /** 专属数据目录根；不给就全放内存（只给真客户端自查用） */
  homeDir: string | undefined;
  /** 端口：固定的、一段里挑、或随机 */
  port: PortPlan;
  /** 听哪个地址：默认只听本机 127.0.0.1；局域网部署给 0.0.0.0 */
  listenHost?: string;
  /** 把编好的界面发给浏览器：给界面目录（build/client） */
  webDir?: string;
  /** 运行方式：test 时不碰主人的系统（不读正在播放、不连 Discord、不起插件里动系统的事） */
  mode: "normal" | "test";
  /** 开发态（端口、日志、runtime.json 里的 mode） */
  dev: boolean;
  log(line: string): void;
  /** 退出：core 收完自己的之后调它（外壳销毁窗口、退进程） */
  exit(code: number): void;

  /** 以下可选：不给就用纯 Node 的做法或空实现 */
  /** 密钥怎么加密存盘；不给就明文加前缀存（plain:） */
  vault?: Vault;
  /** 选文件夹（浏览器里有自己的选框，回 undefined 就行）、在访达中显示、打开目录 */
  folders?: {
    pickFolder(): Promise<string | undefined>;
    reveal(dir: string): void;
    open?(dir: string): Promise<string>;
  };
  /** 环境页「在终端里打开」 */
  openInTerminal?: (command: string) => Promise<void>;
  /** 桌面窗口：灵动岛、固定小窗、拖组件、客户端开合 */
  desktop?: DesktopFactory;
  /** 插件的桌面卡片窗口 */
  cards?: CardWindows;
  /** 系统权限（辅助功能之类） */
  permissions?: PermissionSystem;
  /** 插件后台（插件 2.0 之前是 Electron 的隐藏窗口） */
  pluginHosts?: PluginServiceDeps["hosts"];
  /** 插件卸掉后清它在浏览器里存的东西 */
  clearPluginStorage?: (id: string) => Promise<void>;
  /** 设置变了：外壳同步窗口底色、菜单之类 */
  onSettings?: (next: Settings) => void;
  /** 更新：当前 .app 在哪（开发态 null，只能看不能装） */
  updateBundle?: string | null;
  /** 取插件仓库：测试换成拷本地目录 */
  git?: GitRunner;
  /** 对话换成假 agent（测试、自查） */
  fakeLaunch?: Launch;
  /** 环境服务换成测试替身（界面自查要看「缺依赖」的样子） */
  environment?: (events: EventHub) => EnvironmentService;
  /** 不马上读主人的环境、不查新版（接口测试用） */
  idle?: boolean;
  /** 允许连本机 Discord（开发态默认不连，免得顶掉正式版的线上状态） */
  allowDiscord?: boolean;
}
