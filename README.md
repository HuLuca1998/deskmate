# Deskmate

办公室里每个人电脑上的 agent 副手：替主人接活、答问，小事自己办，拿不准的回来问主人。

- **没有中心服务器**。每人装同一个 app，彼此对等，靠局域网发现。
- **每个人的电脑就是隔离边界**。开不开放、开放哪些项目，由主人决定。
- **聊天留在 Discord**，每人有自己的 bot；**任务全部落成 GitHub issue**。
- **小内核 + 插件**。内核只管 agent 连接、会话、事件流、存储、主人（怎么找到主人、主人是谁），其余都是插件。

仅限办公室内部使用。「Deskmate」这个名字与多个公开产品重名，对外发布前必须改名。

## 现状

仓库按 [adr-007](docs/adr-007-仓库重组与客户端框架.md) 分成两块：`server/` 是 Node 一侧（Electron 主进程，不是中心服务器），`client/` 是界面。已有的在下面逐项列着；同事之间互相接活那一半（对等通信）还没做。

| 目录 | 是什么 |
| --- | --- |
| `server/` | Electron 主进程、本机接口服务、命令行、存盘、更新；`server/src/contract/` 是共用的约定，见 [server/AGENTS.md](server/AGENTS.md) |
| `client/` | 界面：React + Vite，版面是 dockview，见 [client/AGENTS.md](client/AGENTS.md) |
| `docs/` | 产品决定、ADR、规范 |
| `scripts/` | 仓库级检查（`scripts/check.mjs` 是清单）、打包、发布 |

`build/`（编译产物、打包的 .app）、`tmp/`（测试客户端 spike、设计草稿 design 等本机留着参考的）、`node_modules/` 只在本机，不进 git。

### 客户端

```bash
make install         # 第一次：装 server 和 client 的依赖
make start           # 编好并打开客户端
make verify          # 一键验证：仓库检查、Biome、tsc、测试
make help            # 全部命令
```

- **整个窗口是一个 dockview**：贴着窗口上沿是一整条顶部栏，空白处能拖窗口；红绿灯和切换菜单的按钮固定在最左边，页签从菜单右边开始排、菜单窄了就往左挪（但让开那几个按钮）。面板贴边排、1 像素的缝分开；一组只有一个面板时显示成标题、不能关，有几个页签时每个页签上有小叉。
- **固定到桌面**：标签栏右端的图钉把这一组亮着的面板拿出去，成为置顶的小窗口（所有桌面空间都看得见，抬头能拖），内容和客户端里的实时同步；客户端里那块位置留着，放回来回到原处。重启后都回到客户端里。
- **菜单**是从顶部栏下面开始的侧栏，三档：图标加文字、只有图标、隐藏。左上角的按钮轮着切，设置里也能直接选；图标加文字那一档能拖宽，最宽占窗口的 20%。自带的面板是「首页」（MCP 管理器在设置里，product.md 第 101 条）；下面是「插件」聚合入口，已启用插件的菜单项默认收在里面（悬停或点击在右侧浮出菜单，每项可一键图钉固定/取消固定到侧栏外层，底部直达插件市场与管理插件；点开是插件自己的页面，也能用图钉固定到桌面）；再下面是「项目」（见下面的对话）；左下角是设置。
- **首页**整页是 21 列 × 13 行的方格，随面板等比放大缩小。组件经「组件登记处」登记，只交数据（占几格、现在显示什么）；现在只有两个演示组件：问候、时钟（两种尺寸），角上标着「演示」。编辑、组件库、拖放、钉住、AI 换摆法都还没做。
- **设置**（左下角按钮或 `⌘,`）：居中对话框，左边搜索和分类、右边一行一项；`Esc` 关。分类有「通用」（开机启动、启动时驻留灵动岛、保持在线、隐藏菜单栏图标、专属数据目录展示与一键访达打开、缓存隔离统计与一键清理）、「外观」（八个内置主题加一个自定义主题、菜单三档、恢复默认版面）、「灵动岛」、「权限」、「插件市场」、「插件」（安装、已装插件列表与一键检查全部更新，每个已装插件在下方单独占一个子菜单）、「关于与更新」。
- **专属数据目录与缓存隔离**：默认存放在 `~/.deskmate/`（支持 `DESKMATE_HOME` 覆盖，与 Chromium 内部缓存彻底分离，启动时自动从旧 `~/Library/Application Support/Deskmate/` 无缝迁移）：`config/` 放应用配置、`plugins/registry.json` 与 `plugins/installed/<id>/` 放插件代码、`plugins/state/<id>/setting.json` 与 `data.json` 放插件配置与持久数据、`cache/updates/` 与 `cache/plugins/<id>/` 放按来源隔离的可清理缓存、`runtime.json` 放本机运行态。做法见 [adr-014](docs/adr-014-专属数据目录与缓存隔离.md)。
- **关于与更新**（设置里）：版本号、检查更新、当前版本到最新版本之间每一版的说明（最多 5 条）、一键「更新并重启」（下载可暂停、断了接着下）。每天自动查一次 GitHub Releases。发布仓库在打包时写进 `.app`，没写就显示「未配置发布地址」；开发态（`make start`）只提示不安装。更新后旧版退出、拉起新版并确认它起来了，没起来再开，过程记在 `~/.deskmate/logs/relaunch.log`。做法见 [adr-006](docs/adr-006-版本与更新.md)。
- **本机接口**：界面和命令行都调 server 起的本机 HTTP 服务（只听 127.0.0.1、要令牌），变化经推送流（SSE）实时到界面；左下角的绿点是推送流连着。规范见 [15-api](docs/rules/15-api.md)，为什么见 [adr-008](docs/adr-008-本机通信.md)。
- **命令行**：app 开着时 `scripts/deskmate status`、`settings get`、`settings set appearance.mode=dark`、`pins pin home`、`events`、`routes`（或 `make cli ARGS="…"`），加 `--json` 原样输出；要先 `make build`。
- **灵动岛**：屏幕顶上正中一条黑的，接着刘海；鼠标移上去展开，下面是岛上的组件，右上角的按钮打开客户端。设置里的「灵动岛」能调固定展开、大小、不透明度、背景、列数行数。还没有宠物、毛玻璃、往岛上拖组件。
- **编辑首页**：右下角悬浮玻璃胶囊的编辑图标进出编辑；空格子显示虚线框，组件左上角的减号拿掉，多尺寸组件右下角可拖弧形手柄实时缩放，拖着换位置（只能放空格子，放不下会滑回去），`Esc` 退出。首页和岛上的摆法存在专属目录的 `config/placements.json`。进编辑时旁边开一个组件库窗口（左边搜索和分类，右边每种组件一张活小样），点一下放到首页第一个空位，也能按住拖到首页或灵动岛（影子跟着鼠标跨窗口走，到首页按首页的倍数变大小，岛放不下的会变淡、被拒）；退出编辑或关掉它就收起。编辑时灵动岛一直展开，也有减号和虚线空格，能在岛上拖着换位置。
- **权限**：设置里的「权限」列出辅助功能、屏幕录制、麦克风、通知现在开没开，点一下去授权或打开系统设置那一页；功能要用而没开时弹窗说明。开发态（`make start`）里系统认的是 Electron，不是 Deskmate。命令行 `scripts/deskmate permissions require microphone` 能叫出申请弹窗。
- **系统组件**：正在播放接上了真数据（见下面「正在播放」）；勿扰、无线局域网、蓝牙、音量、亮度、打开 App、电池还只是样子，标「占位」。首页和岛上都摆着一套默认的。
- **外来插件**：从任意 git 仓库热安装，装、更新、开关、卸载都不重启。设置里的「插件」分类提供安装表单、已安装插件列表与批量检查更新；每个已装插件在左侧「插件」下有单独子菜单，集中展示状态、版本、更新、卸载、开关、配置目录直达、隔离缓存占用与一键清理、清单生成的设置项、灵动岛宠物联动开关、桌面卡片开关与尺寸切换，以及自带设置页。插件检出放在专属目录的 `plugins/installed/<id>/`，记录在 `plugins/registry.json`，配置（安装时由仓库根目录 `setting.json` 与清单默认值校验落盘）和持久业务数据分别在 `plugins/state/<id>/setting.json` 与 `data.json`，可清理缓存在 `cache/plugins/<id>/cache.json`（经 `ctx.cache` 访问，接口 `1.3.0`）。有后台代码的插件各跑在一个隐藏的沙箱窗口里，没有 Node；插件经自己来源下的 `deskmate-plugin://<id>/__api/v1/…` 调宿主，只能连清单里声明过的地址。清单里声明的桌面卡片经 `plugins/openDesktopCard`（插件自己经 `ctx.desktop`）开成透明、无框、置顶的小窗口，支持可选 `expanded` 双尺寸一键切换（`plugins/resizeDesktopCard`），重启后都关着。做法见 [adr-009](docs/adr-009-外来插件与热安装.md)、[adr-010](docs/adr-010-歌词插件.md) §5、[adr-014](docs/adr-014-专属数据目录与缓存隔离.md) 与 [16-plugins](docs/rules/16-plugins.md)。
- **对话与项目**：菜单里的「项目」一节，每个项目是本机的一个文件夹，下面列它的对话；新建对话选 agent（现在接了 codex 和 agy，要本机装着 `codex-acp` / `agy`），右键项目能复制名字、在访达里显示、移除（只移出列表，不删文件夹）。一个对话是一个 dockview 面板：思考（「思考了 47 秒」可展开）、计划（这一轮还在跑时钉在输入框上方、带进度条、可收成一行，一轮结束回到对话里）、工具调用（每条一行，相邻的收成一行「已运行 N 个命令 · 正在 …」，点开看命令、输出、退出码、改了几行）、Markdown 正文；agent 要权限或要主人回答时出权限卡、表单卡（单选、多选、填空、开关；codex 选了「None of the above」才出补充框），答完收成一行。「工作中 N 秒」在输入框上面固定的一行；输入框一直能打字，跑着时发送键换成停止。右上角的环境信息（本机、项目文件夹和分支、指令文件、agent 版本、当前配置、MCP 工具数、上下文用量）可收起。每个对话一个 agent 进程，闲 10 分钟关掉，再说话时续上原会话；记录存在 `data/sessions/`。对话能归档：从侧栏拿掉、关掉进程、记录留着，再说话或点取消归档就回来；侧栏「项目」旁的「查看全部对话」进「对话」页（活跃 / 已归档两栏、搜索、按项目筛）。接一家新的 agent 是 `server/src/chat/agents/` 下加一个文件。做法见 [adr-017](docs/adr-017-对话与项目.md)；自查 `make start ARGS="--shots=<目录> --only=chat"` 用进程内的假 agent，前面加 `DESKMATE_CHAT_REAL=1` 接本机真的 codex（打字、点允许、答表单，记帧和布局位移）。
- **会话工作台**（adr-023）：装了会话插件时，对话面板顶栏右上角多一排视图开关（放不下的进下拉），点开的视图停靠在对话的左、右、下，能拖到别的边、叠成页签、拖着改大小；关掉记住位置，再开回原处；`⌘1`…`⌘9` 按顺序开关。版面按对话各存各的（`config/workbench.json`，接口 `dock/getWorkbench`、`dock/saveWorkbench`）。对话里点文件、agent 替主人打开文件，落在这个对话自己的视图里。第一个会话插件是「工作区」0.3.0（文件树、预览、Git 三个视图；原来菜单里的「文件」「Git」两项随它拿掉了）；终端没做。浏览器里还加载不了插件页面，视图里显示占位（adr-024 §5）。
- **agent 设置**：每家 agent（codex、agy）的模型表和每个模型支持的思考等级从 ACP 拉来，存在 `cache/agent-catalogs-v1.json`、记拉取时间；第一次打开设置自动拉，手动刷新、agent 升级（版本变了）、Codex 配置改了都会重拉，平时新建对话顺手更新。新建对话的默认值（模型、思考等级、权限模式，codex 还有 Fast 和协作模式）存在 `config/agent-defaults-v1.json`，建对话时先模型后思考等级套上，失效的跳过，对话里照样能改。设置里「Codex」页的「模型表与新对话默认」和新的「Antigravity」页看版本、拉取时间、模型表（每个模型的思考等级）、改默认值、手动刷新。图标运行时从本机装的 ChatGPT.app、Antigravity.app 里读单色模板图（设置菜单、新建对话菜单、对话顶栏都用），没装就用通用图标；自查 `make start ARGS="--shots=<目录> --only=agy"`（或 `--only=codex`）截这两页。接口 `agents/listSettings`、`agents/refreshCatalog`、`agents/updateDefault`，推送 `agents.changed`。做法见 [adr-019](docs/adr-019-agent设置与模型表.md)。
- **MCP 集中管理**：设置里的「MCP」分类汇总插件提供的工具和主人自己加的 MCP 服务（贴 `{"mcpServers":…}` 配置或填表，本机命令或网址；环境变量、请求头的值加密存盘），每个服务一个总开关，点开到单个工具：开关、影响等级（只看 / 改本机 / 别人会看到）、调用前（每次问我 / 直接用；「每次问我」暂时等于拒绝，主人确认的流程还没做）。所有服务经一个网关交给 agent：`mcp/createMount` 发一个挂载，同时回 http 和 stdio（`deskmate mcp-bridge`）两种 `mcpServers` 写法；命令行 `scripts/deskmate mcp list`、`mcp mount`。插件声明 `permissions.tools` 后经 `ctx.tools.register` 提供工具（插件接口 `1.5.0`），清单 `contributes.mcp` 可以带自己的 MCP 服务，装时审批卡原样显示命令。codex 走 http、agy 走 stdio 都实测调通。做法见 [adr-016](docs/adr-016-MCP集中管理.md)。
- **运行日志**：主进程的输出写进 `~/.deskmate/logs/main.log`（开发态在 `~/.deskmate-dev/logs/`），带时间，满 1 MB 换一份；客户端窗口页面里的报错、页面进程没了、卡住也记在这里（前缀 `[client]`）。出了问题先看这里。
- **环境**：设置里的「环境」列出本机依赖（Homebrew、Node、Git、codex-acp、codex、agy、media-control、uv），每项找出本机的每一份（来源、路径、版本、新版），装了多份能选用哪一份（默认跟终端一样用 PATH 里第一份）；缺的能用 Deskmate 自己装的勾选后并行装进 `~/.deskmate/tools`（先列命令，确认才跑），只能在终端装的打开「终端」，别的给官方链接；每天查一次新版、只标不自动更新；装和更新开始时转圈、结束提示成功或失败，几个更新可以一起点、一起跑。agent 和 MCP 的进程都用启动时读一次的主人 shell 环境（`$SHELL -ilc`），从 Dock 打开也找得到 nvm 装的命令。接口 `environment/*`，推送 `environment.changed`。Codex 自己的配置（`config.toml` 的模型、服务商、思考强度、模型表，`auth.json` 的 `OPENAI_API_KEY`）有接口 `codex/*`：按行改、别的内容一字不动、写前留 `.bak`，密钥只露末尾几位；设置里「Codex」一页改这些。做法见 [adr-018](docs/adr-018-环境与依赖.md)。
- **正在播放**：系统组件「正在播放」显示封面、歌名、歌手和进度，按钮控制系统的播放；读不到时显示「没有在播放」、按钮置灰。经第三方命令行工具 media-control 读系统的 MediaRemote（网易云、QQ 音乐、浏览器里放的都算），本机接口 `media/getNowPlaying`、`media/controlMedia`，变了推 `media.changed`（不带封面，封面在接口回的里）。插件在清单里声明 `permissions.media` 后经 `ctx.media` 拿。打包版 `Deskmate.app` 内置 `media-control`（`Resources/media-control/`），开发态用 Homebrew 装的 `media-control` 或环境变量 `DESKMATE_MEDIA_CONTROL`；找不到时正在播放不可用，别的照常。做法见 [adr-011](docs/adr-011-读正在播放.md)。
- **歌词插件**（第一个外来插件，单独的公开仓库 [HuLuca1998/deskmate-plugin-lyrics](https://github.com/HuLuca1998/deskmate-plugin-lyrics)，GPL-3.0）：在设置的「插件」里填这个地址就能装。菜单里多一项「歌词」：左边封面和播放控制，右边滚动歌词、逐字填色；首页和灵动岛上的「两行歌词」与「透明歌词」组件支持逐字填色与换句动效；桌面歌词卡片支持小卡片与大窗口双尺寸切换；歌词缓存在隔离的 `ctx.cache`（500 首 LRU，跨播放器规范命中）；偏移、第二行显示什么、三个歌词源的开关在「设置 → 插件 → 歌词」里。歌词从 QQ 音乐、网易云、LRCLIB 查，逻辑移植自开源的 Lyrimuse。为什么这么做见 [adr-010](docs/adr-010-歌词插件.md)。
- **资源监控插件**（独立公开仓库 [HuLuca1998/deskmate-plugin-monitor](https://github.com/HuLuca1998/deskmate-plugin-monitor)）：对标 iStat Menus 的本机资源监控（仅 Deskmate 内部，不占系统顶部菜单栏，不联动宠物）。宿主按需提供只读系统采集接口 `ctx.system`（插件接口 `1.4.0`，按需启停：插件接口 `1.6.0` 起按主题订阅，没有一条推送流订着就停；资源监控的组件要数据，所以它开着时后台一直订着，页面看不见时页面那几份退订，见 adr-021，非 sudo 采集 Apple Silicon 能效/性能核与单核占用、内存压力与四色细分、GPU/显存/渲染/图块、磁盘读写与卷空间、网络收发与本机 IP、电池健康及 CPU/内存/网络/磁盘/能耗五大资源 Top 榜），并配通用 `metrics` 多尺寸仪表组件（`1×1`～`6×3`，支持首页与灵动岛）及双尺寸桌面浮窗；`0.2.0` 起给 agent 提供三个只读 MCP 工具（系统概况、资源 Top 榜、最近趋势）。做法见 [adr-015](docs/adr-015-资源监控与系统采集.md)。
- 关掉客户端窗口是收回灵动岛：窗口缩进岛里，app 还开着；岛上右上角的按钮是开关（藏着就从岛上长出来，在最前面就收回去），点程序坞图标也能叫出来，`⌘Q` 退出。同一时间只开一个，再启动会把已开着的叫到前面。
- **图标**：程序坞里是彩色的团子图标；菜单栏上是团子的线条图标，点开有「打开 Deskmate」、设置、退出（菜单栏的面板还没做）。源文件和生成见 [11-assets](docs/rules/11-assets.md) §4–§7。
- 加 `-- --shots=<目录>` 是自查：换几个主题、菜单三档、设置、窄宽两种尺寸各存一张窗口画面并打出菜单换档的帧耗时，跑完自动退出，不读不写上面的存盘。

打包和发布（只在 macOS 上）：

```bash
DESKMATE_RELEASE_REPO=<owner/repo> make app                      # 打出 build/app/Deskmate.app（ad-hoc 签名）
scripts/release-macos.sh [版本号]                                 # 构建 → zip → tag → GitHub Release；由人发起
```

版本号缺省按上个 tag「逢十进位」（0.5.9 → 0.6.0）。发布脚本要求仓库有 GitHub 远端、`gh` 已登录、工作区干净。发布仓库是 [HuLuca1998/deskmate](https://github.com/HuLuca1998/deskmate/releases)，2026-12-01 发了第一版 0.1.0（用户让 Claude 发的，用来测发布和一键更新）。

构建方式和选型见 [adr-005](docs/adr-005-正式骨架的构建.md)、[adr-007](docs/adr-007-仓库重组与客户端框架.md)。

### 技术验证（只在本机）

一次性的技术验证和测试客户端 2026-12-01 起在不进 git 的 `tmp/spike`（只在本机才有，adr-007），结论都已写回 adr-002；要跑它看 `tmp/spike/AGENTS.md`。

### 文档

| 文档 | 管什么 |
| --- | --- |
| [docs/product.md](docs/product.md) | 产品设计：已定的决策、核心流程、还没定的问题 |
| [docs/adr-001-无中心对等架构.md](docs/adr-001-无中心对等架构.md) | 为什么不要服务器，三条通道各管什么 |
| [docs/adr-002-技术栈.md](docs/adr-002-技术栈.md) | 为什么全栈 TypeScript，哪些待首个 spike 验证 |
| [docs/adr-003-原生毛玻璃.md](docs/adr-003-原生毛玻璃.md) | 全栈 TypeScript 的一个例外：为什么毛玻璃要用原生代码，边界在哪 |
| [docs/adr-004-插件接口.md](docs/adr-004-插件接口.md) | 插件是什么、拿得到什么、插件之间怎么协作、模块怎么提供 |
| [docs/adr-009-外来插件与热安装.md](docs/adr-009-外来插件与热安装.md) | 从任意 git 仓库热安装插件：沙箱进程、清单、安装流程、插件自带的页面、更严的护栏 |
| [docs/adr-010-歌词插件.md](docs/adr-010-歌词插件.md) | 第一个外来插件：歌词从 Lyrimuse 移植，宿主要补的「正在播放」、歌词样式、透明桌面窗口 |
| [docs/adr-011-读正在播放.md](docs/adr-011-读正在播放.md) | 为什么用 media-control 读系统的私有接口、找不到时怎么办、打进 app 包与签名实测 |
| [docs/adr-012-Discord正在收听.md](docs/adr-012-Discord正在收听.md) | 零依赖直连本机 Discord IPC 同步正在收听、内置公开 ID 与封面查询 |
| [docs/adr-013-宠物接口与动作系统.md](docs/adr-013-宠物接口与动作系统.md) | 灵动岛宠物悬空垂腿动作系统、插件 `ctx.pet` 接口与每插件联动开关 |
| [docs/adr-014-专属数据目录与缓存隔离.md](docs/adr-014-专属数据目录与缓存隔离.md) | 专属目录 `~/.deskmate/`、旧目录自动迁移、插件默认 `setting.json` 与 `ctx.cache` 隔离清理 |
| [docs/adr-015-资源监控与系统采集.md](docs/adr-015-资源监控与系统采集.md) | 只读系统资源采集 `ctx.system`（按需启停、非 sudo）、通用 `metrics` 组件与资源监控插件边界 |
| [docs/adr-016-MCP集中管理.md](docs/adr-016-MCP集中管理.md) | 一张登记表、一个网关：插件和主人的 MCP 统一开关，经单一挂载交给 agent |
| [docs/adr-017-对话与项目.md](docs/adr-017-对话与项目.md) | 第一版对话：项目即文件夹、一个对话一个 agent 进程、事件文件存记录、交互卡片落库为主人请求 |
| [docs/adr-018-环境与依赖.md](docs/adr-018-环境与依赖.md) | 读一次主人的完整环境给子进程用、依赖表、认得多份并选用哪份、并行安装与更新 |
| [docs/adr-019-agent设置与模型表.md](docs/adr-019-agent设置与模型表.md) | 每家 agent 的模型表（含每个模型的思考等级）从 ACP 拉来缓存、什么时候重拉、新对话的默认值、图标从本机 app 里读 |
| [docs/adr-021-插件接口1.6与插件性能.md](docs/adr-021-插件接口1.6与插件性能.md) | 插件接口 1.6（`1.6.0` 已做批 A、B，批 C 开发体验没做；工作区接口挪到 1.7）：推送按主题订阅、队列封顶；页面可见性和后台的「在场」；后台和页面互通；写设置、`onDispose`、出错自动重启、能力表；升级审批补全；存盘和发文件不卡主进程 |
| [docs/adr-022-打开中介与对话联动.md](docs/adr-022-打开中介与对话联动.md) | 「打开」中介（插件接口 `1.8.0`）：对话里点文件、agent 调插件的工具、agent 干活碰到文件，都经宿主挑插件、把面板摆到对话右边、把目标送进页面；工具调用带上是哪个对话在调 |
| [docs/adr-023-会话工作台.md](docs/adr-023-会话工作台.md) | 一个对话一套版面：对话在中间，会话插件声明的视图停靠在左、右、下，能关、能拖、能叠成页签，关掉记住位置；入口在对话顶栏右上角；「打开」先走对话自己的工作台；插件严格分 app 插件和会话插件（插件接口 1.9）。宿主框架已做，「工作区」插件拆视图、终端还没做 |
| [docs/adr-024-web版与三种终端.md](docs/adr-024-web版与三种终端.md) | 同一套界面装在 macOS 客户端、电脑浏览器、iPhone 浏览器里：三步走（本机同源 + 无头自查 → 插件页面走 HTTP 子域 → 局域网入口）。第一步已做：服务能把界面发给浏览器（只有无头自查入口开着，正式客户端不开），`make web-check` 三种尺寸无头自查；手机尺寸的界面还没适配 |
| [docs/adr-020-工作区与工作台.md](docs/adr-020-工作区与工作台.md) | 文件、Git、对话里点文件的方案（还没动工）：宿主的工作区服务（读、监听、git、「打开」中介）+ 外来插件「工作区」画界面；授权按插件 × 项目 × 能力；git 怎么安全地跑；不建持久索引 |
| [docs/对标.md](docs/对标.md) | 工作台对标 Codex、Claude、Antigravity 三家桌面 app：逐项「有 / 缺 / 不做」和在哪一步做 |
| [docs/adr-005-正式骨架的构建.md](docs/adr-005-正式骨架的构建.md) | 正式骨架怎么构建：React + Vite、dockview 的 React 版、主进程用 tsc 编、测试直接跑 `.ts` |
| [docs/adr-006-版本与更新.md](docs/adr-006-版本与更新.md) | 版本、更新检查与一键更新：为什么自己写、打包和发布脚本、验证到了哪一步 |
| [AGENTS.md](AGENTS.md) | 所有 AI 代理的入口：原则、硬规矩、开工收工、命令（Claude 与 Codex 共用） |
| `tmp/design`（不进 git，adr-007） | 设计资源：吉祥物（六种状态、可换皮肤），`design/preview.html` 一页看全；Dock 和菜单栏图标的源文件在 `server/assets/icons/` |
| [docs/rules/](docs/rules/INDEX.md) | 规范全文：工作流程、提交、代码、内核与插件、Electron、界面、色彩、动效、测试、文档 |

下一步见 [docs/product.md §待定问题](docs/product.md#待定问题)：「动工前必须定」的三条都已有结论：插件接口（adr-004，其中几条待首个 spike 验证）、个人助理、app 第一眼看到什么。剩下的是不卡动工的细节，以及 adr-002 与 adr-004 里列的待验证项。

## 前身

acpp（同级目录 `../acpp`，不在本仓库里）是前身：单机、单人的 ACP 管理面板，功能全部编译进后端，没有扩展缝，2026-11 决定换架构重做。它的代码不搬，搬的是三样知识：

- 两端 adapter（codex-acp / claude-agent-acp）的协议实测结论与差异收敛思路（acpp `docs/adr-001`、`docs/adr-011`）
- 桌面壳的教训（acpp `docs/adr-015`：WKWebView 拖窗卡顿，必须用 Electron）
- Discord 频道工作区的实测手法（acpp `docs/adr-016` ~ `adr-018`）
