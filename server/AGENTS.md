# server/ · Node 一侧（core + Electron 外壳）

**不是中心服务器**（product.md 第 2 条）。这里是每人那台 Deskmate 的后端：一份不认识 Electron 的 core（全部服务和接口），
两个入口装它——`serve.ts` 纯 Node（局域网部署、开发、测试），`index.ts` Electron 外壳（再开灵动岛这些系统窗口）。为什么见 [adr-030](../docs/adr-030-web为主与插件出沙箱.md)。
界面在 `../client/`。为什么这么分见 [adr-007](../docs/adr-007-仓库重组与客户端框架.md)。

## 目录

| 目录 | 管什么 |
| --- | --- |
| `src/core/` | **唯一的装配** `createCore(host)`：起全部服务、本机接口、退出收尾；`host.ts` 是外面要交进来的东西，`desktop.ts` 是桌面那几样的接口和没有桌面时的空实现 |
| `src/serve.ts` | 纯 Node 入口：`--test` 是无头自查（临时目录、随机端口、假 agent、示例数据），`--lan` 让局域网连 |
| `src/index.ts` | Electron 外壳入口：装 core，再开客户端窗口、灵动岛、菜单栏 |
| `src/shell/` | 外壳才有的：钥匙串、系统权限、选文件夹框。**只有 `index.ts`、`windows/`、`shell/`、`preload/`、`selfcheck/` 能 import electron**（`make check` 拦） |
| `src/http/` | 本机 HTTP 服务：鉴权、信封、推送流、路由；装配点只有 `mount.ts`（docs/rules/15-api.md） |
| `src/modules/<模块>/` | 每个模块 `api.ts`（收发，键是路由名）/ `service.ts`（业务）两层，在 `http/mount.ts` 合起来挂上；`update/` 是版本检查与一键更新（adr-006） |
| `src/cli/` | 命令行 `deskmate`：从 `runtime.json` 找到 app，调同一套接口 |
| `src/windows/` | 窗口：客户端窗口、灵动岛、形变舞台（整屏、永远穿透）、组件库、固定到桌面的小窗口、插件的桌面卡片（透明无框）、应用菜单、菜单栏图标 |
| `src/i18n/` | 主进程自己画的文字（应用菜单、菜单栏图标的小菜单）；别处只发词条的键 |
| `assets/icons/` | Dock 图标、菜单栏图标的 SVG 源文件；`make build` 画到 `build/icons/`（docs/rules/11-assets.md §4–§7） |
| `src/plugins/` | 外来插件（插件接口 3.0，adr-034）：插件是一组命令，`node-host.ts` 有调用时才起这个插件的进程（经看护器起，闲 30 秒就退），`runner.ts` 是进程里跑命令的那头，`rpc.ts` 两头的 JSON-RPC，`triggers.ts` 替插件听定时、换歌、路径、组件露着，`presence.ts` 页面和组件格子露没露着，`session-state.ts` 按对话的页面状态，`bridge.ts` 命令和页面共用的转接表，`page-sdk.ts` 发给页面的 sdk，`static.ts` 发页面文件；git 拉取、读清单也在这。管插件的接口在 `modules/plugins/` |
| `src/mcp/` | MCP 网关（adr-016）：把插件的工具、主人加的服务转给 agent；`downstream.ts` 一条下游连接，`downstreams.ts` 管它们的生死；服务和接口在 `modules/mcp/` |
| `src/supervisor/` | 子进程看护器（adr-030 §9）：agent、MCP 下游、插件后台各起一个进程组，退出时整组收掉；在跑的登记在 `<数据目录>/run/children.json`，下次启动按 pid 和启动时间清残留 |
| `src/worktree/` | 派子 agent 时创建和清理独立 Git worktree（adr-026）；「打开」中介另在 `modules/open/`，约定在 `contract/open.ts`（adr-022） |
| `src/chat/` | 对话（adr-017）：`acp/` 标准 ACP（起进程、连接、消息读成事件），`agents/` 一家 agent 一个适配文件，`live.ts` 一个对话连着的进程，`live-launch.ts` 起进程和接会话要带的，`compaction.ts` 该不该替主人压缩（adr-019），`store.ts` 存盘，`attachments.ts` 主人传的附件（存盘、按 agent 收得下的内容块交出去，adr-033），`project-files.ts` @ 引用搜项目文件，`dispatch/` 派子 agent 的纯部件（规矩和信封的字、通知存盘、工具定义，adr-026）；服务和接口在 `modules/sessions/`（派遣服务是 `dispatch.ts`，归档递归 `dispatch-archive.ts`，上级放行的护栏 `dispatch-guard.ts`，挂着的请求 `dispatch-asks.ts`，盯空转 `dispatch-watch.ts`，验收角色 `dispatch-consult.ts`，独立工作区 `dispatch-space.ts`，角色的工具 `dispatch-roles.ts`）；角色和调用记录在 `modules/roles/`，主对话的目标在 `modules/goals/` |
| `src/env/` | 环境（adr-018）：读主人的 shell 环境给子进程、依赖表、找每一份、查新版、排安装和更新的任务；服务和接口在 `modules/environment/` |
| `src/codex/` | 按行改 TOML，只动指定的几行（product.md 第 92 条）；读写 codex 自己配置的服务和接口在 `modules/codex/` |
| `src/media/` | 调 media-control 读写系统的正在播放（adr-011）；服务和接口在 `modules/media/` |
| `src/store/` | 专属数据目录（`~/.deskmate/`，支持 `DESKMATE_HOME`）、开发态运行模式与端口段分配（`runtime-mode.ts`）、旧 `userData` 自动迁移与原子 JSON 存盘（adr-014） |
| `src/preload/` | 沙箱里的 preload，只交出接口的地址和令牌 |
| `src/selfcheck/` | 真客户端的自查：存窗口画面、量帧（会在桌面上出窗口，先问用户，09-testing §8）；浏览器能测的会迁走（adr-030 第 5 期） |
| `src/testing/` | 测试用的：`core.ts` 的 `testCore()`（真装配 + 临时目录，接口测试都用它）、`real-spaces.ts`（真装配 + 真 git 仓库，对话工作区整条线的测试用）、进程内的假 agent、`serve.ts --test` 预置的示例数据和自查用的会话插件 |
| `src/contract/` | **和界面、命令行共用的约定**：路由表、错误码表、事件表、信封（`api/`），设置、主题表、更新状态和收的一端的检查。只放纯函数，不引 Electron、不引 Node（`make check` 拦） |

## 坑

- 相对引用带 `.ts` 后缀，只引类型的写 `import type`；不用 enum、构造函数参数属性（测试直接用 Node 跑 `.ts`，adr-005 §5）。
- **不加跨进程消息**：唯一的一条是 preload 交出接口地址（`app:endpoint`）。加功能走「加一个接口」（docs/rules/15-api.md §10）。
- service 不认识 HTTP，出错只抛 `ApiError`（码在 `contract/api/errors.ts`）；给用户看的字只发词条的键（`msg()`），不写句子。
- 编译产物在仓库根的 `build/server/`；界面在 `build/client/`，窗口按「编好的主进程文件」的相对位置找它们，打进 `.app` 后相对位置不变。
- 「是不是打包版」看有没有 `build-info.json`，不用 `app.isPackaged`。
- 专属数据目录正式版默认 `~/.deskmate/`，开发态自动隔离到 `~/.deskmate-dev/`（端口段 `47900–47949`，独立 `userData` 单实例锁，默认不开灵动岛、不抢 Discord RPC）；Chromium 内部缓存留在各自的 `userData`（adr-014）。
- 更新的测试起本地 HTTP 服务、用 `ditto`，只在 macOS 上跑得了。
- **插件的两头单独跑**：`plugins/page-sdk.ts` 原样（去掉类型）发给浏览器，什么都不许引；`plugins/runner.ts` 在插件进程里跑，只许引 `rpc.ts` 和 `node:*`（`make check` 拦）。

## 命令（在仓库根跑）

`make build`、`make serve`（纯 Node 起，界面在浏览器里）、`make web-check` / `make web-serve`（无头自查，不起 Electron）、`make start`（隔离开发态；加 `ARGS=--island` 开开发态灵动岛、`ARGS=--shots=<目录>` 自查、`ARGS=--apply-update` 走一遍更新）、`make dev-stop`（精准停开发进程，绝不关正式版）、`make dev-cli ARGS="status"`、`make test`、`make app` 打包。Electron 在 AI 工具的命令沙箱里起不来，要在终端面板里跑。
