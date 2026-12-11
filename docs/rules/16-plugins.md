# 16 · 插件规范与插件仓库规范

本文是 Deskmate 外来插件的设计、目录组织、配置、数据与缓存隔离、界面与发布的统一规范。
架构原理见 [adr-009](../adr-009-外来插件与热安装.md) 与 [adr-014](../adr-014-专属数据目录与缓存隔离.md)。

> **插件接口 2.0（2026-12-11）**：后台改成看护器起的 Node 进程、页面在 sandbox iframe 里经父页面转，`permissions` 只剩 `tools`、`context`、`freeTools`、`dataQuota`。本篇里讲 1.x 沙箱、`hosts` / `media` / `systemMonitor` / `workspace` 权限、`ctx.media` / `ctx.system` / `ctx.workspace` / `ctx.git` 的段落以 [adr-030](../adr-030-web为主与插件出沙箱.md) 的「补记 · 插件 2.0 的细节」为准；五个插件迁完时整篇重写。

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
├── src/                   # 后台逻辑与纯函数源码（带单元测试）
│   └── main.ts            # 后台入口（编译为 dist/main.js）
├── ui/                    # 自带页面源码（菜单页、桌面双尺寸卡片、可选自定义设置页）
└── dist/                  # 必须提交进仓库的打包产物（清单 main 与 ui 指向这里）
    ├── main.js            # 单文件打包后的后台脚本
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
  "version": "0.1.0",
  "engines": { "deskmate": "^1.5" },
  "main": "dist/main.js",
  "ui": "dist/ui",
  "permissions": {
    "hosts": [],          // 最小化声明：仅列出确实需要访问的域名，禁止 *.com 顶级通配
    "media": false,       // 读取/控制本机正在播放
    "systemMonitor": true,// 只读本机资源快照（adr-015），SDK 里叫 ctx.system
    "tools": true         // 用 ctx.tools 给 agent 提供工具（adr-016），必须有 main
  },
  "contributes": {
    "menu": [             // 可选。有自己要看的内容才声明；只有设置的插件不声明，设置照样按 fields 生成（product.md 第 101 条）
      { "id": "main", "title": "资源监控", "icon": "activity", "page": "index.html" }
    ],
    "widgets": [          // 首页与灵动岛组件（写清 description 供 AI 自动编排）
      { "id": "overview", "title": "系统总览", "description": "...", "sizes": [[2, 1], [4, 1], [4, 2]] }
    ],
    "desktop": [          // 透明无框双尺寸桌面固定卡片（product.md 第 70 条）
      {
        "id": "hud",
        "title": "资源浮窗",
        "page": "card.html",
        "width": 340,
        "height": 170,
        "expanded": { "width": 680, "height": 420, "page": "panel.html" }
      }
    ],
    "settings": {
      "fields": [ /* 声明全部可配置字段及其类型、范围与默认值 */ ]
    }
  }
}
```

- **权限最小化**：只申请真正用到的权限；用户安装与升级审批卡会高亮每一项新增权限。
- **`engines.deskmate` 版本对照**：
  - `^1.0`：基础沙箱、菜单、组件、桌面卡片、设置、`ctx.http`、`ctx.media`、`ctx.data.get/save`
  - `^1.1`：`ctx.data.read/write` 按键读写
  - `^1.2`：（宠物联动，2026-12-11 删掉）
  - `^1.3`：`ctx.cache` 独立可清理插件缓存与 `setting.json` 默认配置规范
  - `^1.4`：`permissions.systemMonitor` 与 `ctx.system`（adr-015）
  - `^1.5`：`permissions.tools` 与 `ctx.tools`、`contributes.mcp`（adr-016）
  - `^1.6`：按主题订阅（SDK 按注册的回调自动订，不用管）、`ctx.ui.visible/frame/onVisibility/onFrame`、`ctx.onPresence`、`ctx.broadcast` / `ctx.onMessage`、`ctx.data.onChange` / `ctx.cache.onChange`、`ctx.settings.set`、`ctx.onDispose`、`ctx.api` 能力表；出错自动重启（adr-021）
  - `^1.7`：工作区只读——`permissions.workspace`（`files` / `git` 只认 `"read"`）、`ctx.workspace`（projects / request / list / stat / read / contentUrl / watch）、`ctx.git`（只读查询）、`contributes.opens` / `launcher`（先声明，宿主的「打开」中介后接）；读哪个项目要主人按项目点头（adr-020 §3、§4）
  - `^1.8`：「打开」中介——`ctx.open(target)` 请宿主把文件、改动、提交开到对话右边，`ctx.onOpen(fn)` 页面收目标（`source` 是 `user` / `agent` / `follow`），`contributes.opens[].menu` 指定由哪个菜单页处理，工具的 `run(args, call)` 拿得到 `call.origin`（哪个对话、哪个项目在调）（adr-022）；工作区的 git 路径一律相对项目根，`git.repo`、`git.worktrees` 不再带本机的绝对路径（adr-020 补记）
  - `^1.9`：会话插件——`contributes.views`（对话工作台里的工具视图，`dock` 是默认停靠边）、`opens[].view`、`ctx.view`（视图页面属于哪个对话、哪个项目）（adr-023）
  - `^1.10`：Git 只读补三样——`ctx.git.log` 多一个 `ref`（看某个分支的历史）、`ctx.git.commitFiles(project, { commit })`（一次提交改了哪些文件、各增删多少行）、`ctx.git.commit(project, { commit })`（说明全文和包含它的分支）、`ctx.git.diff` 多一个 `commit`（提交里某个文件的改动）；提交号只收 7～40 位十六进制（adr-020 补记）。写操作第一批：清单 `permissions.workspace.gitWrite: true`（要同时有 `git: "read"`），`ctx.git.update(project, { branch })` 只做快进，`ctx.git.push(project, { branch })` 请宿主开推送确认框、主人点了才推，强推只能主人在框里选（adr-025）
  - `^1.11`：agent 一侧补四样（adr-027 §9、adr-028）——
    - **工具结果带视图**：`run` 回 `{ content, view }`，`view` 只给界面画卡片、不交给 agent；现在认 `receipt`（改动回执）、`json`、`markdown` 三种，超限或坏的整个丢掉、结果照常。
    - **回执撤回**：回执 `{ id, title, scope?, changes: [{ label, before?, after? }], undo }`，`undo` 为真时对话里有「撤回」「恢复」；在后台用 `ctx.receipts.handle(({ action, receipt }) => …)` 接住，做成就返回、做不成就抛错。
    - **开场带入**：`permissions.context: true`（要有 `main`），后台用 `ctx.context.provide(req => ({ text, items }))`；对话第一轮发出前来要，限时 800 毫秒、每家 ≤ 4000 字，内核包成 `<deskmate-context>` 块。
    - **装时免问**：`permissions.freeTools: ["工具名"]`（要先有 `tools: true`），agent 调它们不再问主人；自标 `outward` 的不算，主人在 MCP 管理器里改回「每次问」以主人为准。
    - **数据配额**：`permissions.dataQuota`（MB，1～16），`ctx.data` 上限跟着放开。
    - `run(args, call)` 的 `call.origin` 多一个 `audience`（现在都是 `owner`）。三项权限在更新时变多都要主人再点头。
  - `^1.12`：`contributes.mcp` 的 stdio 条目补两样（adr-029 §3.1）——参数、命令、环境里写 `${plugin}` 换成插件的安装目录（主人加的服务不换）；`keepAlive: true` 插件开着就起、停了就关，不等第一个用得着的会话，出错照旧停在「出错」等主人重启。
- **两种插件，严格二选一**（product.md 第 113 条）：声明了 `views` 的是**会话插件**，只在对话界面里用，不能再声明 `menu`、`widgets`、`desktop`、`launcher`，`opens` 每一项都要写 `view`；别的是 **app 插件**。设置字段、给 agent 的工具、MCP 两种都能有。一个会话插件可以给多个视图。
- **版本写法**：只写 `^1.x`、`^1.x.y` 或精确版本；不写 `>=`、`*`，不声明兼容还没出的主版本（adr-021 §4）。
- **能力判断**：1.6 起看 `ctx.api.granted`，不靠「属性在不在」。
- **名字对照**（为了不弄坏已装的插件，不改名）：清单的 `systemMonitor` = SDK 的 `ctx.system`；组件 `sizes` 是格数 `[宽, 高]`，桌面卡片 `width` / `height` 是像素。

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

**缓存编写硬要求**：

1. **避免重复外部请求**：凡结果可复用的外部查询（如按歌名+歌手+时长查询歌词），**必须先查 `ctx.cache`**，命中直接用，不要每次切歌/重放都重新发网络请求。
2. **自带淘汰上限与过期策略**：插件写入 `ctx.cache` 时应带 `cachedAt` 时间戳和条数上限（例如 LRU 保留最近 200～500 首歌的歌词，未命中的空结果设较短 TTL 如 12～24 小时），防止缓存无限膨胀。
3. **响应缓存清理事件**：插件后台及页面若维护内存缓存，**必须订阅 `ctx.cache.onCleared`**，在用户于设置页点击「清理缓存」时立即清空内存副本。
4. **互不越界**：各插件缓存物理隔离在 `cache/plugins/<id>/`，插件看不到也不得触碰其他插件的缓存或宿主配置。

---

## 5. 界面、组件与动效规范

1. **主题变量**：所有自带页面通过 `ctx.theme()` / `ctx.onTheme()` 继承宿主注入的 CSS 变量（`--background`、`--foreground`、`--card`、`--primary`、`--ok`、`--warn`、`--destructive` 等），同时适配深色与浅色主题，禁止写死亮暗配色（[07-color.md](07-color.md)）。
2. **组件多尺寸紧凑适配**：优先使用宿主固定组件样式（才能上灵动岛并垫原生液态玻璃），且遵循 [06-ui.md](06-ui.md) §3.1，提供小/中/大尺寸供用户拖拽弧形手柄缩放，1 行高能排清楚绝不浪费 2 行。
3. **桌面固定双尺寸卡片**：遵循 [product.md](../product.md) 第 70 条，去掉内部常驻标题栏与多余装饰，内容满铺；尽量提供 `expanded` 大窗口配置以便一键切换。
4. **按钮与动效**：动作按钮用图标配 `title` 与 `aria-label`（硬规矩 7）；动画只动 `transform` 与 `opacity`（硬规矩 5）；非激活或暂停态不空转 `requestAnimationFrame`。
5. **看不见就停**：页面看不见时停动画、停轮询（1.6 起听 `ctx.ui.onVisibility`，之前看 `document.visibilityState`）；后台没有页面看得见时停高频定时器（`ctx.onPresence`）。后台和页面要共享的数据用 `ctx.broadcast` 或 `ctx.data.onChange`，不各自轮询、不各自重算一份。`ctx.broadcast` 会先等这一端的订阅在宿主那边生效再发（最多 3 秒），所以先 `onMessage` 再发请求就收得到回音；对方没开着时消息照样丢，要的东西请求方自己重发，或者后台起来时广播一条「我起来了」、页面收到就重取（adr-021 补记 2026-12-11）。
6. **收尾**：后台要存的东西在 `ctx.onDispose` 里存，限时 3 秒，过时直接关；崩溃、卡死不走收尾，重要数据随写随存。activate 之后没接住的异常只记日志、不停插件；进程没了、卡死、activate 失败才算出错，宿主按 1 秒 / 5 秒 / 30 秒重启，10 分钟内第 4 次就停下等主人。

---

## 6. 插件质量检查与接入插件市场

提交或发布插件仓库前自检：

- `deskmate-plugin.json` 字段合法、`engines.deskmate` 与用到的 SDK 能力匹配；
- 根目录存在 `setting.json`（凡有设置字段者）且与 `fields` 一致；
- 可复用查询走 `ctx.cache`、支持 `onCleared`，持久用户数据走 `ctx.data`；
- 核心解析/业务逻辑具备单元测试，跑过基础通过 + 改坏代码变红两轮（[09-testing.md](09-testing.md)）；
- 在真实 Deskmate 中走完「检查 → 安装 → 改设置 → 清理缓存 → 升级 → 停用 → 卸载」全流程；
- **自研插件第一次推到 GitHub 的同一次，就在 `client/src/plugins/plugin-market.json` 里登记**，随下一个客户端版本发布；漏了用户在插件市场里看不到它（用户 2026-12-08：「以后不要再忘记注册」）。
