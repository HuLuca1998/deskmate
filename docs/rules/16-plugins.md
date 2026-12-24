# 16 · 插件规范与插件仓库规范

本文是 Deskmate 外来插件的设计、目录组织、配置、数据与缓存隔离、界面与发布的统一规范。
架构原理见 [adr-034](../adr-034-插件改成命令.md)（插件接口 3.0：插件是一组命令，有调用才起进程，没人用就退）、[adr-030](../adr-030-web为主与插件出沙箱.md)（以主人身份跑、页面在 sandbox iframe 里）、[adr-009](../adr-009-外来插件与热安装.md)（装、更新）与 [adr-014](../adr-014-专属数据目录与缓存隔离.md)（目录）。


---

## 1. 插件仓库标准目录结构

一个 Deskmate 插件就是一个独立的 git 仓库，支持直接通过仓库地址热安装（安装时不跑 `npm install`、不跑构建，见 adr-009 §2）。仓库应遵循以下结构：

```text
deskmate-plugin-<id>/
├── deskmate-plugin.json   # 必填：插件清单（id、版本、引擎、权限、贡献点）
├── setting.json           # 推荐：插件默认配置（安装时经校验落盘到 ~/.deskmate/plugins/state/<id>/setting.json）
├── README.md              # 必填：插件说明、功能截图、权限用途与开发命令
├── LICENSE                # 必填：开源许可（移植第三方代码时遵守原许可）
├── package.json           # 开发期构建与测试脚本（不参与用户安装）
├── src/                   # 命令和纯函数源码（带单元测试）
│   └── main.ts            # 命令入口（编译为 dist/main.js，Node 里跑的 ES 模块，export const commands = { 名字: (params, ctx) => 结果 }）
├── ui/                    # 自带页面源码（菜单页、桌面双尺寸卡片、可选自定义设置页）
└── dist/                  # 必须提交进仓库的打包产物（清单 main 与 ui 指向这里）
    ├── main.js            # 单文件打包后的命令入口
    └── ui/                # 静态 HTML/JS/CSS 产物
```

- **仓库命名**：`deskmate-plugin-<id>`，与清单中的 `id` 一致（小写字母、数字、连字符，2～32 位，不得使用保留前缀 `system / demo / deskmate / app / plugin / plugins`）。
- **禁止符号链接**：清单 `deskmate-plugin.json`、默认配置 `setting.json` 及 `dist/` 产物均不得为指向仓库外的符号链接，宿主通过 `lstatSync` / `realpathSync` 拦截。
- **体积与干净**：`dist/` 只提交实际运行必需的压缩产物，不提交 `node_modules/`、测试快照、临时文件或个人密钥。

---

## 2. 清单（`deskmate-plugin.json`）与接口版本

```jsonc
{
  "id": "monitor",
  "name": "资源监控",
  "description": "实时监控本机 CPU、GPU、内存、磁盘、网络与各资源 Top 进程",
  "version": "0.4.0",
  "engines": { "deskmate": "^3.0" },
  "main": "dist/main.js",   // 可选：导出 commands 的 ES 模块；有调用时宿主才起进程跑它，闲 30 秒就退
  "ui": "dist/ui",
  "permissions": {          // 只剩和 agent 有关、要主人知道的几样；别的写了算清单错误
    "tools": true           // 给 agent 提供工具，要和下面的 tools 对得上
  },
  "tools": [                // 给 agent 的工具写在清单里（宿主不起进程就能登记）；被调时跑同名命令，或 command 指的那条
    { "name": "system_overview", "description": "...", "inputSchema": { "type": "object" }, "effect": "read" }
  ],
  "on": [                   // 触发器：宿主替插件听，到时候跑命令
    { "command": "sample", "visible": ["overview"], "every": "2s" },  // 组件露着时每 2 秒；藏了就停
    { "command": "prune", "every": "6h" }                               // 没写 visible 的定时最短 1 分钟
  ],
  "commands": { "scan": { "timeout": 120 } },   // 命令超时（秒），默认 30（agent 调的工具默认 60），最长 600
  "contributes": {
    "menu": [ { "id": "main", "title": "资源监控", "icon": "activity", "page": "index.html" } ],
    "widgets": [ { "id": "overview", "title": "系统总览", "description": "...", "sizes": [[2, 1], [4, 1], [4, 2]] } ],
    "desktop": [ { "id": "hud", "title": "资源浮窗", "page": "card.html", "width": 340, "height": 170,
                   "expanded": { "width": 680, "height": 420, "page": "panel.html" } } ],
    "settings": { "fields": [ /* 全部可配置字段及其类型、范围与默认值 */ ] }
  }
}
```

- **权限只有五样**：`tools`（给 agent 工具）、`context`（对话开场带入一段话）、`freeTools`（装时免问的工具名，要先有 `tools`）、`alwaysAsk`（永远每次问的工具名：权限卡不给「总是允许」、MCP 页设不成「直接用」，不能和 `freeTools` 重叠；接口 2.3 起，adr-032 §3.1）、`dataQuota`（`ctx.data` 上限，MB，1～16）。
  `hosts`、`media`、`systemMonitor`、`workspace`、`pet` 是 1.x 的，2.0 写了装不上。插件装了就能以主人的身份读写文件、跑程序、联网，审批卡如实写着；真正的边界是装的时候主人点头。
- **`engines.deskmate`**：现在是 `^3.0`。2.x 的插件装不上（没有常驻的 `activate` 了），按 [adr-034](../adr-034-插件改成命令.md) §4 迁，六个自研插件的迁法可以照抄。只写 `^3.x`、`^3.x.y` 或精确版本，不写 `>=`、`*`。
- **两种插件，严格二选一**（product.md 第 113 条）：声明了 `views` 的是**会话插件**，只在对话界面里用，不能再声明 `menu`、`widgets`、`desktop`、`launcher`，`opens` 每一项都要写 `view`；别的是 **app 插件**。设置字段、给 agent 的工具、MCP 两种都能有。
- **`contributes.mcp`**：只用来声明现成的外部 MCP 程序；stdio 条目里写 `${plugin}` 换成安装目录；哪个对话要用才起，`keepAlive` 3.0 起不认（adr-034 §2.1）。插件自己的工具写进清单的 `tools`，不要为了它再起一个 MCP 程序。
- **名字对照**：组件 `sizes` 是格数 `[宽, 高]`，桌面卡片 `width` / `height` 是像素。

## 2.1 命令和页面 ★

接口的真源是两个文件：命令拿到的 ctx 在 `server/src/plugins/runner.ts`，页面的 ctx 在 `server/src/plugins/page-sdk.ts`；宿主那边谁能调什么看 `server/src/plugins/bridge.ts` 的 `METHODS`（`only: "backend"` 就是只给命令）。为什么这么做见 [adr-034](../adr-034-插件改成命令.md)。

- **插件是一组命令，没有常驻进程**：`main` 导出 `commands = { 名字: async (params, ctx) => 结果 }`。有调用（页面 `ctx.call`、agent 调工具、开场带入、撤回回执、触发器）时宿主才起这个插件的进程，跑完再留 30 秒给紧跟着的调用（保温），没人调就退；只是没写 `visible` 的触发器（没人看着的定时任务）调的，跑完不保温、马上退（adr-035）。进程的命令行末尾带插件 id，活动监视器里认得出。
  所以**每条命令放在全新的进程里也必须跑对**：内存里的东西只能当缓存，要留到下次的写 `ctx.data` / `ctx.cache` / 自己的文件。命令里能用 Node 的一切（`node:fs`、`node:child_process`、全局 `fetch`），不许用浏览器的东西。
  进程的环境里有 `DESKMATE_PLUGIN_DATA_DIR`、`DESKMATE_PLUGIN_CACHE_DIR`（同 `ctx.dataDir` / `ctx.cacheDir`）和 `DESKMATE_MODE`（`normal` / `dev` / `test`）；清单里的 stdio 命令拿到同一份。
  **开发版和无头自查会和正式版同时开着**：插件自己起的东西、写的文件按这几个变量分开，不写死端口和 `~/.deskmate` 下的路径。**不许自己起常驻的服务或子进程**——进程闲了就会被收掉。
- **同时来的调用**：一个插件平时只有一个进程，几条调用会在里面并发跑。读改写同一份数据（`ctx.data.get` 再 `save`）的命令自己在进程里排队（一个模块级的 Promise 链就够），不然后写的盖掉先写的。保温到期、清缓存时宿主先发 bye，进程把正在跑的命令和没回的宿主调用做完再退，最多 2 秒（命令外自己起的定时器不等），这期间新来的调用会起新进程——跨进程的一致靠数据里自己的版本号（记忆插件的做法），别指望进程里的变量。
- **入口要轻**：每次冷起都要 import 一遍 `main`（约 50 毫秒），别在模块顶层做重活、别打进用不到的大依赖。
- **约定的命令名**：`context`（对话开场带入，回 `{ text, items? }`，限时 800 毫秒；请求在 `params`，同一份也在 `ctx.origin`）、`receipt`（撤回 / 恢复回执，`params` 是 `{ action, receipt }`）。工具的命令由清单 `tools[].command` 指，不写就跑同名的。
- **触发器**（清单 `on`）：`visible`（这些固定样式组件露着时才听，露出来先跑一次）、`every`（`1s`～`24h`；不带 `visible` 的最短 `1m`，宿主记着上次跑的时间，app 重启接着算、过了点的开起来 30 秒后补一次）、`media`（换歌、暂停、拖进度）、`paths`（`~/` 或绝对路径，变了合一批再跑）、`settings`（主人改了设置）、`chatDeleted`（3.2：主人删了对话，命令收 `{ sessions }`，清自己按对话存的文件）。上一次没跑完不叠，跑完补一次。`paths` 递归听；路径还不存在时宿主开着期间每 5 秒再看一次，建出来先跑一次。
- **页面**：sandbox iframe，没有 allow-same-origin——`localStorage`、`sessionStorage`、`indexedDB`、cookie 都用不了，要存的用 `ctx.data` / `ctx.cache`；直接 `fetch` 外网会碰上 CORS（来源是 `null`），一律经命令。页面照旧 `import { connect } from "/__deskmate/sdk.js"`。
- **页面调命令**：`await ctx.call("名字", params)`，命令出错就 throw：页面收到的 `PluginApiError` 码是 50214，`message` 就是命令抛的那句话（截到 500 字）；超时是别的码。命令收到 `ctx.signal` 时（超时、宿主不等了）应尽快停。
  要实时的页面**自己在看得见时定时 `call`**（`ctx.ui.onVisibility` 停），不要指望插件那头一直推。
- **推给页面**：命令里 `ctx.emit(topic, data)`，页面 `ctx.onMessage(topic, fn)`（这个插件一个页面都没开着时宿主不推）；页面之间用 `ctx.broadcast`（发的那个页面自己不收）。命令收不到广播。
- **组件内容**：固定样式组件由命令 `ctx.widgets.update(组件, 样子)` 交，宿主存着照画，插件进程退了也在；要随时间变的（歌词逐行、进度）尽量一次交整段带时间的数据，让宿主按时间自己往下走。
- **按对话的页面状态**：页面 `ctx.session.set(key, value)`（不写对话就是视图所在的对话），命令 `ctx.session.get(key)` 按调用方的对话读——比如 agent 问「我现在看着哪个文件」。只在内存里，app 重启要页面再报；报的页面关了宿主清掉它报的那几条（3.1）。
- **盯文件变化**（3.1）：页面 `await ctx.watchPaths([绝对路径…], fn)`，宿主替它递归听，变了合一批（约 0.1 秒）只推给这个页面，`fn` 收 `{ paths, overflow }`；再调换一组，回的 `stop()` 停，页面关了宿主自己停。不用为了盯文件定时调命令、让插件进程一直活着。路径写得死的、要在没页面时也跑的，用清单触发器的 `paths`。
- **看对话里发生的事**（3.2，只给会话插件的视图）：`ctx.chat.onFacts(fn)` 登记时给一次整份、之后有新事约半秒合一批再给；`ctx.chat.facts()` 取一次。给的是视图所在的对话和它派出去的每一路：`lanes` 是有哪几条线、各做得怎么样，`facts` 按时间排，有主人的话、计划、工具调用、等主人和答复、一轮起止，形状在 `server/src/contract/chat/facts.ts`；不带命令输出、文件内容和 agent 的正文。不起插件进程，也不用自己再存一份。
- **请对话面板做事**（3.2，同上）：`ctx.chat.reveal({ t, id? })` 滚到那一处；`ctx.chat.draft(text)` 往输入框里放一段话，不发送，由主人自己发。这个窗口里没开着那个对话时抛错。
- **两边都有的**：`settings`、`data`、`cache`（页面另有 `onChange`、`onCleared`）、`desktop.open/close`、`open`、`media`（正在播放，宿主一份大家共用）。
  **只给命令的**：`widgets.update`、`emit`、`projects.list()`（带项目的绝对路径）、`secrets`、`resources.provide`、`session.get`、`http.fetch`、`origin`（工具调用方：对话、项目、agent、勾了的资源）、`signal`。
  **只有页面的**：`call`、`broadcast` / `onMessage`、`media.onChange`、`session.set`、`onOpen`、`theme` / `onTheme`、`ui.visible / frame / onVisibility / onFrame`、`view`、`inClient`、`chat`（`addRef`、`facts`、`onFacts`、`reveal`、`draft`）。
- **密钥**（接口 2.3）：`ctx.secrets.get(key)` / `set(key, value | null)` / `keys()`，经宿主的钥匙串加密存在插件状态目录，不留数据的卸载一起删。密码、令牌只放这里，不放 `settings`、`data`；页面要存就经 `ctx.call` 交给命令，命令不回值给页面（只回「填过没有」）。
- **项目资源**（接口 2.3，adr-032 §4）：插件管着的、要按项目给的东西（服务器、数据库连接这类）在命令里用 `ctx.resources.provide([{ id, kind, name, note? }])` 报一整张清单（变了再报，宿主存着），主人在项目设置的「资源」里给每个项目勾。工具调用的 `ctx.origin.resources`、开场带入请求的 `resources` 是本项目勾了的 id；没勾的就当不存在，按名字点也回「没有」。
- **出错**：命令抛错、进程崩了都只坏这一次调用，下一次起新进程，插件不标出错；`main` 找不到才标成出错，等主人手动重启。

---

## 3. 默认配置文件规范（`setting.json`） ★

每个声明了设置项（`contributes.settings.fields`）的插件，应在仓库根目录提供一份 `setting.json`：

```json
{
  "refreshSeconds": 2,
  "tempUnit": "celsius",
  "showTopProcesses": true
}
```

1. **单一真值与严格校验**：
   - `deskmate-plugin.json` 的 `contributes.settings.fields` 定义字段结构、类型、范围、选项与兜底默认值；
   - 根目录 `setting.json` 提供开箱即用的默认配置值（JSON 对象，≤ 64 KB，非符号链接）；
   - 安装时宿主自动把 `setting.json` 逐项按 `fields` 校验合并后，写入专属目录 `~/.deskmate/plugins/state/<id>/setting.json`。未声明或非法的字段会被安全丢弃。
2. **升级不覆盖用户修改**：
   - 插件升级或同源保留数据重装时，保留 `~/.deskmate/plugins/state/<id>/setting.json` 中用户已改过且依然合法的值，仅为新版本新增的字段补齐默认值。
3. **只放配置、不放缓存**：
   - `setting.json` 仅存用户偏好与运行参数，严禁往里面塞业务数据或网络缓存。

---

## 4. 三层存储与缓存隔离规范 ★

Deskmate 为每个插件在 `~/.deskmate/` 下分配三个职责彻底分离的存储面，**严禁混用**：

| 存储面 | SDK 接口 | 磁盘位置 | 配额 | 用途 | 清理缓存时 |
| --- | --- | --- | --- | --- | --- |
| **配置** | `ctx.settings` | `~/.deskmate/plugins/state/<id>/setting.json` | 受字段表约束 | 用户偏好、开关、阈值、单位 | **保留** |
| **持久数据** | `ctx.data` | `~/.deskmate/plugins/state/<id>/data.json` | ≤ 1 MB，清单 `dataQuota` 可申请到 16 MB | 不可轻易重建的用户数据（手动歌词偏移、自建歌单、自定义规则等） | **保留** |
| **缓存** | `ctx.cache` | `~/.deskmate/cache/plugins/<id>/cache.json` | ≤ 16 MB | **可重新拉取/重建的缓存**（歌词查询结果、封面缩略、接口响应、历史快照） | **清空并通知插件** |
| **自己的文件** | `ctx.dataDir` / `ctx.cacheDir` | `plugins/state/<id>/files/`、`cache/plugins/<id>/files/` | 不限 | 放不进 JSON 的：数据库、大文件、自己起的服务的运行文件（放 `dataDir`） | `dataDir` 保留，`cacheDir` **整个删掉** |

**缓存编写硬要求**：

1. **避免重复外部请求**：凡结果可复用的外部查询（如按歌名+歌手+时长查询歌词），**必须先查 `ctx.cache`**，命中直接用，不要每次切歌/重放都重新发网络请求。
2. **自带淘汰上限与过期策略**：插件写入 `ctx.cache` 时应带 `cachedAt` 时间戳和条数上限（例如 LRU 保留最近 200～500 首歌的歌词，未命中的空结果设较短 TTL 如 12～24 小时），防止缓存无限膨胀。
3. **响应缓存清理事件**：页面若维护内存缓存，**必须订阅 `ctx.cache.onCleared`**，在用户于设置页点击「清理缓存」时立即清空内存副本；宿主同时会关掉还在保温的插件进程，命令里的内存缓存跟着作废。
4. **互不越界**：各插件缓存物理隔离在 `cache/plugins/<id>/`，插件看不到也不得触碰其他插件的缓存或宿主配置。

---

## 5. 界面、组件与动效规范

1. **主题变量**：所有自带页面通过 `ctx.theme()` / `ctx.onTheme()` 继承宿主注入的 CSS 变量（`--background`、`--foreground`、`--card`、`--primary`、`--ok`、`--warn`、`--destructive` 等），同时适配深色与浅色主题，禁止写死亮暗配色（[07-color.md](07-color.md)）。
   - **质感也跟宿主走**：宿主连同颜色一起发来卡片和分隔线的变量。卡片用 `--tile-surface` 作底、`--shadow-tile` / `--shadow-tile-hover` 作边和顶光（不另画 1px 硬边框）；栏与栏、头与身的分隔线用 `--group-ring`；圆角从 `--radius` 推。每个都写退路（`var(--shadow-tile, …)`），单独打开没有宿主变量时照样能看。标题用正文色，强调色留给数据和要点。资源监控 0.4.1、记忆 0.2.1 是照这条改的样子。
2. **组件多尺寸紧凑适配**：优先使用宿主固定组件样式（才能上灵动岛并垫原生液态玻璃），且遵循 [06-ui.md](06-ui.md) §3.1，提供小/中/大尺寸供用户拖拽弧形手柄缩放，1 行高能排清楚绝不浪费 2 行。
3. **桌面固定双尺寸卡片**：遵循 [product.md](../product.md) 第 70 条，去掉内部常驻标题栏与多余装饰，内容满铺；尽量提供 `expanded` 大窗口配置以便一键切换。
4. **按钮与动效**：动作按钮用图标配 `title` 与 `aria-label`（硬规矩 7）；动画只动 `transform` 与 `opacity`（硬规矩 5）；非激活或暂停态不空转 `requestAnimationFrame`。
5. **看不见就停**：页面看不见时停动画、停轮询（听 `ctx.ui.onVisibility`）；组件的触发器写 `visible`，藏了宿主就不跑。命令和页面要共享的数据放 `ctx.data` / `ctx.cache`（页面 `onChange` 收），不各自重算一份。
6. **出错**：见 §2.1「出错」。
7. **只客户端有的入口**：访达、用默认应用打开、在终端里打开这些动的是跑服务那台电脑的桌面，只在 macOS 客户端里给（[product.md](../product.md) 第 117 条「只客户端有」）。页面用 `ctx.inClient()` 判断（插件接口 2.2.0 起；旧宿主没有就当 `false`），网页端、局域网连进来的不露这些入口；样式可以用 `<html data-shell="client|web">`。
8. **右下角让开**：客户端里的菜单面板、固定小窗，右下角压着外壳的悬浮操作栏（[product.md](../product.md) 第 80 条）。宿主经 `--deskmate-corner-inset` 告诉页面这一块多大（那两处 64px，别处 0px），贴底又贴右的按钮行用它让开（`padding-right: var(--deskmate-corner-inset, 0px)`）。增删改的表单优先用居中弹窗，不做贴右下的抽屉。
9. **往对话里加引用**：文件树这类视图要把文件交给对话，用 `ctx.chat.addRef(路径)`（插件接口 2.4.0 起，adr-033 §8）：在主人点的这个窗口里把 `@路径` 插进视图所在对话的输入框，路径相对项目、或项目里的绝对路径都行，认不得时抛错。不要自己拼 `@路径` 发消息，也不要用 `broadcast` 绕；旧宿主没有 `ctx.chat` 就不露这个入口。

---

## 6. 插件质量检查与接入插件市场

提交或发布插件仓库前自检：

- `deskmate-plugin.json` 字段合法、`engines.deskmate` 与用到的 SDK 能力匹配；
- 根目录存在 `setting.json`（凡有设置字段者）且与 `fields` 一致；
- 可复用查询走 `ctx.cache`、支持 `onCleared`，持久用户数据走 `ctx.data`；
- 核心解析/业务逻辑具备单元测试，跑过基础通过 + 改坏代码变红两轮（[09-testing.md](09-testing.md)）；
- `make plugin-check P=<插件仓库>`（在 Deskmate 仓库里跑）全过：无头浏览器把菜单页、桌面卡片、工作台视图、组件库开一遍，深浅两套，再看页面都关了以后插件进程有没有自己退掉（没人用就不该占内存）；截图在 `tmp/plugin-shots/<id>/`，看一遍；
- **自研插件第一次推到 GitHub 的同一次，就在 `client/src/plugins/plugin-market.json` 里登记**，随下一个客户端版本发布；漏了用户在插件市场里看不到它（用户 2026-12-08：「以后不要再忘记注册」）。
