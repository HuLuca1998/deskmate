# app/ · 桌面 app（正式代码）

Electron 主进程、preload、React 界面。构建方式和为什么这么选见 [adr-005](../docs/adr-005-正式骨架的构建.md)。
现在只有客户端窗口：dockview 外壳、三档菜单、首页方格与组件登记处、设置（外观、关于与更新）。灵动岛、菜单栏形态、内核与插件、任何业务都还没有。

## 目录

| 目录 | 管什么 | 跑在哪 |
| --- | --- | --- |
| `src/main/` | 窗口、应用菜单、存盘、跨进程的主进程一头、自查截图 | 主进程（Node，ESM） |
| `src/preload/` | 只把 `window.deskmate` 交给页面 | 沙箱里的 preload（CommonJS） |
| `src/ipc/` | 两头的约定（`contract.ts`）和收到东西后的检查（`checks.ts`） | 两边共用 |
| `src/theme/` | 主题表、`--h-*` 变量推导、对比度 | 两边共用 |
| `src/settings/` | 设置的形状、默认值、合并与检查 | 两边共用 |
| `src/update/` | 更新状态的形状和页面收到时的检查 | 两边共用 |
| `src/main/update/` | 查 Releases、续传下载、替换 `.app`、重启（adr-006） | 主进程 |
| `src/renderer/` | 页面：`shell/` 外壳与菜单，`home/` 首页与组件，`settings/` 设置对话框，`motion/` 量帧，`ui/` 图标，`styles/` 样式 | 页面 |

两边共用的是纯函数，不碰 DOM、不碰 Electron，测试直接跑。

## 写法上的坑

- **相对 import 带 `.ts` / `.tsx` 后缀**，只引类型的写 `import type`。测试用 Node 直接跑 `.ts`，不带后缀或把类型当值引会在运行时报错（adr-005 §5）。
- **不用 enum、构造函数参数属性**（`erasableSyntaxOnly`）。
- **preload 不能 import 自己的文件**（沙箱）。加频道：先在 `ipc/contract.ts` 的 `Channel` 加名字，再在 preload 和 `main/ipc.ts` 各写一遍，收的一端在 `ipc/checks.ts` 加检查和测试。
- **主进程的设置为准**：页面改设置先按本地算的画，主进程合并、存盘后广播回来的那份再覆盖（`settings/use-settings.ts`）。
- **dockview 画的面板拿不到 App 的 props**，从 `shell/shell-context.ts` 的 context 取。
- **分组的记号**（菜单那组、贴顶那排、让开顶部栏固定按钮的那组）由 `shell/mark-groups.ts` 在版面变动后打，样式按记号走；版面变了却没重打记号，标签栏就会画错；菜单换档时每一帧只用 `shiftLeads` 按菜单宽度写让位，不量位置。
- 首页组件只按格子排版，字号留白按 44 的基准写在 `styles/home.css`，用 `--w`、`--h` 调；缩放由 `home-panel.tsx` 统一做。
- 新的组件先在 `home/widgets.ts` 的 `WidgetView` 里有对应的样子；组件只交数据，不带画界面的代码（adr-004 §8）。
- 存盘文件名带版本号（`settings-v1.json`），改了形状就升版本，不兼容旧的。
- **「是不是打包版」看 `.app` 里有没有 `build-info.json`**，不用 `app.isPackaged`（打包脚本没改 Electron 的可执行文件名，它永远是 false）。
- 更新的测试会起本地 HTTP 服务、用 `ditto` 解包，只在 macOS 上跑得了。

## 命令（在仓库根跑）

```bash
npm run verify                          # 文档、行数、Biome、tsc、测试
npm start                               # 编好并打开客户端
npm start -- --shots=<临时目录>          # 自查：几个主题、菜单三档、设置、窄宽两种尺寸各存一张窗口画面，并打出 FRAMES
scripts/build-macos-app.sh              # 打包成 build/app/Deskmate.app；DESKMATE_RELEASE_REPO 写进发布仓库
```

自查用临时的用户数据目录，不读不写主人的存盘；终端里看 `SHOT`、`FRAMES` 开头的行。
走一遍真更新：打两个版本的包，本地起个 HTTP 服务冒充 GitHub，用 `DESKMATE_RELEASE_REPO`、`DESKMATE_UPDATE_API` 指过去，旧版加 `--apply-update` 启动（adr-006「验证到了哪一步」）。
Electron 在 AI 工具的命令沙箱里起不来，要在普通终端（终端面板）里跑。
