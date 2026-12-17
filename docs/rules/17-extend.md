# 17 · 可扩展的位置：加一样东西改哪里

Deskmate 里「再加一个」的事都有固定的落点。这篇是地图：每个位置是什么、登记在哪、要守什么、漏了谁会报。
细则各在自己的那一篇，这里只给入口，不重复写。

**先分清是哪一种**：给 app 加一种能力 → §2（外来插件，首选）；内核和界面自己的东西 → §3、§4；开发流程 → §5。
能做成插件的不进宿主（[04-kernel](04-kernel.md) §1）。

---

## 1. 每个扩展位置都长这样 ★

1. **一张表**：同类的东西登记在一处，别处不认名字。加一个就是加一行或加一个文件。
2. **一个接口**：新来的只实现接口，宿主只认接口。
3. **漏了有人报**：表的类型是 `Record<名字, …>` 或 `satisfies`，漏登记 tsc 报；类型管不到的由 `make check` 或测试守。
4. **来路不明的数据在入口查一遍**：清单、请求体、存盘读回来的，都在 `contract/` 里有 `read*`（[05-electron](05-electron.md) §3）。

新开一个扩展位置也照这四条做；做不到第 3 条的，在这篇的表里写明「靠自觉」。
往内核加新的碰面的地方先写 ADR（[04-kernel](04-kernel.md) §3）。

---

## 2. 外来插件能接的位置

插件仓库怎么摆、清单怎么写见 [16-plugins](16-plugins.md)；这里列的是清单里每一项接到宿主的哪里。

| 位置 | 插件怎么声明 | 宿主这边 | 细则 |
| --- | --- | --- | --- |
| 菜单页 | `contributes.menu` | 变成 dockview 面板（`client/src/plugins/plugin-panels.ts`） | adr-009 |
| 对话工作台里的视图（会话插件） | `contributes.views` + `opens[].view` | 对话面板里层版面的一个面板（`client/src/panels/chat/workbench/`） | adr-023 |
| 首页 / 灵动岛组件 | `contributes.widgets` | 登记进组件登记处（`client/src/widgets/registry.ts`） | adr-004 §11、[06-ui](06-ui.md) |
| 桌面卡片 | `contributes.desktop` | 透明无框小窗 | product.md 第 70 条 |
| 设置 | `contributes.settings.fields` + 仓库根 `setting.json` | 设置页按字段生成 | [16-plugins](16-plugins.md) §3 |
| 给 agent 的工具 | `permissions.tools` + 清单 `tools`（跑同名命令） | MCP 网关按对话挂载，没免问的就地问主人；被调时才起插件进程 | adr-016、adr-022 §4、adr-034 |
| 定时、换歌、路径变了、组件露着时做事 | 清单 `on` 触发器 | 宿主替插件听，到时候跑命令（`plugins/triggers.ts`） | adr-034 §2.4 |
| 自带的 MCP 服务 | `contributes.mcp` | 网关当下游连 | adr-016 |
| 「打开」的处理者 | `contributes.opens[].menu` + `ctx.onOpen` | 界面挑处理者、摆面板（`client/src/components/shell/open-service.ts`） | adr-022 |
| 请宿主打开 | `ctx.open(target)` | 转接表的 `open` → `ui.openTarget` 推送 | adr-022 §3 |
| 往对话里加引用 | `ctx.chat.addRef(path)` | 转接表的 `chat.addRef` 认路径 → 界面转接交给输入框（`client/src/panels/chat/composer-bus.ts`），不经推送 | adr-033 §8 |
| 读项目文件、git、联网、正在播放 | 命令里自己做（Node 进程，`ctx.projects.list()` 给项目路径） | 宿主不经手 | adr-030 §4、adr-034 |
| 数据与缓存 | `ctx.data` / `ctx.cache` / `ctx.settings` | 三层隔离存盘 | [16-plugins](16-plugins.md) §4 |

**给插件接口加一样东西**（宿主这边）：

1. `server/src/plugins/bridge.ts` 的 `METHODS` 表加一行，写明谁能调（`only: "backend" | "page"`，不写是两边都能）。
2. 命令的 ctx 在 `plugins/runner.ts` 加方法（同时加进 `node-host.ts` 的 `BRIDGE_FOR_COMMANDS`），页面的 ctx 在 `plugins/page-sdk.ts` 加；两个文件单独跑，不许引宿主的别处（`make check` 拦）。
3. 新权限、新清单字段在 `contract/plugins/manifest.ts` 读和查。
4. `contract/plugins/version.ts` 升小版本，[16-plugins](16-plugins.md) §2 的版本对照加一行，决定写进 ADR。
5. 只加不改：已有的字段不改名、不改形状。非改不可的写进 ADR 的「不兼容」，并同次改掉自家插件。

**加一种「打开」的目标**：`contract/open.ts` 的 `OpenTarget` 加一种 `kind` 和它的 `readOpenTarget` 分支。

---

## 3. 宿主（`server/`）里的位置

| 加什么 | 改哪里 | 漏了谁报 | 细则 |
| --- | --- | --- | --- |
| 一个接口 | `contract/api/routes.ts` 一行 + `modules/<模块>/api.ts` 一个键 | tsc（`mount.ts` 的 `satisfies Record<Mounted, Handler>`） | [15-api](15-api.md) §10 |
| 一个模块 | `modules/<模块>/{api,service}.ts`，在 `http/mount.ts` 合进去 | tsc | [15-api](15-api.md) §7 |
| 一种推送事件 | `contract/api/events.ts`；不该补发的进 `http/events-hub.ts` 的 `TRANSIENT`，重连不该重放的进界面的 `ONE_SHOT` | 靠自觉 | [15-api](15-api.md) §6 |
| 一个错误码 | `contract/api/errors.ts` + 中英词条 | `scripts/check/i18n.mjs` | [15-api](15-api.md) §5 |
| 一家 agent | `contract/chat/views.ts` 的 `AGENT_IDS` + `chat/agents/<名>.ts` + `agents/index.ts`。派子 agent 用的几项（关自带子 agent、系统提示词的私有写法、插话、忙时再发话怎么算、权限模式算四档里的哪一档）都是可选的，不写就按握手报的能力走标准 ACP | tsc（`Record<AgentId, AgentAdapter>`） | `chat/agents/adapter.ts` 文件头、adr-017、adr-026 §3.2 |
| 环境里的一个依赖 | `env/catalog.ts` 的 `CATALOG` | 测试 | adr-018 |
| 一条命令行子命令 | `cli/args.ts`；接口型的直接来自路由表 | 测试 | [15-api](15-api.md) §9 |
| 一种窗口 | `windows/` 一个文件，由 `windows/desk-windows.ts` 编排 | 靠自觉 | [05-electron](05-electron.md) §1 |
| 一个设置项 | `contract/settings.ts`（默认值 + 读回检查） | 测试 | [05-electron](05-electron.md) §3 |

内核那几层（`chat/acp/`、`chat/live.ts`、`mcp/`、`modules/sessions/`）不出现任何一家 agent、任何一个插件的名字（硬规矩 2）。

---

## 4. 界面（`client/`）里的位置

| 加什么 | 改哪里 | 细则 |
| --- | --- | --- |
| 一个面板 | `src/panels/<面板>/` + `components/shell/dock.tsx` 的 `COMPONENTS` | [06-ui](06-ui.md) |
| 一种窗口页面 | `src/main.tsx` 按 `?view=` 动态引入，各自一包 | `client/AGENTS.md` |
| 一个内建组件 | `src/widgets/<组件>/` 只交数据（`WidgetSpec`，须接真功能，不上占位假组件），画法在 `widgets/views/`；下线旧内建组件 id 记入 `server/src/contract/placements.ts` 的 `RETIRED_WIDGETS` | [04-kernel](04-kernel.md) §5、[06-ui](06-ui.md) §5.7 |
| 组件的一种样子 | `widgets/registry.ts` 的 `WidgetView` + `widgets/read-view.ts` 校验 + `widgets/views/` 一个画法 | [06-ui](06-ui.md) |
| 设置的一个分类 | `components/settings/sections.ts` 的条目 + 一个 `*-section.tsx` | [06-ui](06-ui.md) |
| 一个主题 | `server/src/contract/theme/themes.ts` 的 `PALETTES` | [07-color](07-color.md)，对比度由 `themes.test.ts` 守 |
| 一种语言、一个词条 | `src/i18n/locales/<语言>/` | `scripts/check/i18n.mjs` |
| 一个接口调用 | `src/api/<模块>.ts` + `lib/query-keys.ts` | [15-api](15-api.md) §8 |

---

## 5. 开发流程里的位置

| 加什么 | 改哪里 | 细则 |
| --- | --- | --- |
| 一项仓库检查 | `scripts/check/<项>.mjs` + `scripts/check.mjs` 的清单 | 清单只写在 `check.mjs` |
| 一个 skill | `.agents/skills/<名>/SKILL.md` + 它的 `INDEX.md` | skill `create-skill` |
| 一条守护钩子 | `.claude/hooks/`，Claude 和 Codex 两边登记 | [12-ai-tools](12-ai-tools.md) |
| 一篇规范 | `docs/rules/NN-*.md` + `INDEX.md` 一行 | [10-docs](10-docs.md) |
| 插件上架 | 推插件仓库的同一次改插件市场的登记 | [16-plugins](16-plugins.md) §6 |

---

## 6. 插件自己的扩展位置

插件内部怎么扩展写在它自己仓库的 README 里，宿主不管。自家的工作区插件有两处：文件预览登记表（加一种文件的看法）、给 agent 的工具表（加一个工具）。
