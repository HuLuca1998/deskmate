# Deskmate

办公室里每个人电脑上的 agent 副手：替主人接活、答问，小事自己办，拿不准的回来问主人。

- **没有中心服务器**。每人装同一个 app，彼此对等，靠局域网发现。
- **每个人的电脑就是隔离边界**。开不开放、开放哪些项目，由主人决定。
- **聊天留在 Discord**，每人有自己的 bot；**任务全部落成 GitHub issue**。
- **小内核 + 插件**。内核只管 agent 连接、会话、事件流、存储、主人（怎么找到主人、主人是谁），其余都是插件。

仅限办公室内部使用。「Deskmate」这个名字与多个公开产品重名，对外发布前必须改名。

## 现状

**设计阶段，还没有正式代码。** 仓库里有文档和一次性的技术验证（`spike/`）。

### 技术验证

`spike/` 下的包验证完结论写回 adr-002，代码不进正式骨架。除 `test-client` 用到 `glass-native` 外，各包互不依赖。

| 包 | 验证什么 | 运行 |
| --- | --- | --- |
| `spike/island-placement` | 纯 Electron 窗口能否摆进菜单栏（刘海）那一行 | `npm --prefix spike run start -w island-placement` |
| `spike/glass-native` | 原生小模块：在窗口的网页层背后按位置垫系统毛玻璃（仅 macOS，需要 Xcode 命令行工具来编译） | 被 `test-client` 使用，不单独运行 |
| `spike/test-client` | 测试客户端：整个窗口是一个 dockview（菜单、首页、会话、任务、布局、外观都是可拖动停靠的面板），菜单可以折叠成一条图标，深色、浅色两种不透明的外观（在菜单面板底部切换），模块首页与模拟 AI 换首页摆法，模块的拖放摆放（添加、挪动、删除）、灵动岛的外观规格（收起 3 档、方格面板的列数行数、材质、背景、不透明度）与岛到客户端的形变 | `npm --prefix spike run start -w test-client` |

首次运行先 `npm --prefix spike install`。`test-client` 连续 300 秒没有操作会自动退出；摆好的布局和设置存在系统的用户数据目录里，重启后还在。首页、会话、任务面板里的内容全是占位的假数据；面板的版面存在窗口自己的本地存储里。加 `-- --open` 启动后直接打开客户端窗口，加 `-- --idle-seconds=<秒>` 改自动退出的时间（0 为不自动退出）；加 `-- --bench` 可连开三次并打印逐帧耗时；加 `-- --shots=<目录>` 只截客户端外壳三个版本的首页和布局页，十几秒跑完；加 `-- --selftest=<目录>` 会自动切各种尺寸截图，并模拟真实鼠标把拖放、添加、删除各走一遍。

### 文档

| 文档 | 管什么 |
| --- | --- |
| [docs/product.md](docs/product.md) | 产品设计：已定的决策、核心流程、还没定的问题 |
| [docs/adr-001-无中心对等架构.md](docs/adr-001-无中心对等架构.md) | 为什么不要服务器，三条通道各管什么 |
| [docs/adr-002-技术栈.md](docs/adr-002-技术栈.md) | 为什么全栈 TypeScript，哪些待首个 spike 验证 |
| [docs/adr-003-原生毛玻璃.md](docs/adr-003-原生毛玻璃.md) | 全栈 TypeScript 的一个例外：为什么毛玻璃要用原生代码，边界在哪 |
| [docs/adr-004-插件接口.md](docs/adr-004-插件接口.md) | 插件是什么、拿得到什么、插件之间怎么协作、模块怎么提供 |
| [AGENTS.md](AGENTS.md) | 工程规范（Claude 与 Codex 共用） |

下一步见 [docs/product.md §待定问题](docs/product.md#待定问题)：「动工前必须定」的三条都已有结论：插件接口（adr-004，其中几条待首个 spike 验证）、个人助理、app 第一眼看到什么。剩下的是不卡动工的细节，以及 adr-002 与 adr-004 里列的待验证项。

## 前身

[acpp](../acpp)（同级目录）是前身：单机、单人的 ACP 管理面板，功能全部编译进后端，没有扩展缝，2026-11 决定换架构重做。它的代码不搬，搬的是三样知识：

- 两端 adapter（codex-acp / claude-agent-acp）的协议实测结论与差异收敛思路（acpp `docs/adr-001`、`docs/adr-011`）
- 桌面壳的教训（acpp `docs/adr-015`：WKWebView 拖窗卡顿，必须用 Electron）
- Discord 频道工作区的实测手法（acpp `docs/adr-016` ~ `adr-018`）
