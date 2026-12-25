# client/ · 界面

React + Vite，版面是 dockview（product.md 第 35 条）。主进程在 `../server/`。为什么这么分见 [adr-007](../docs/adr-007-仓库重组与客户端框架.md)。

## 目录

| 目录 | 管什么 |
| --- | --- |
| `src/main.tsx` `src/app.tsx` | 入口：取设置和版面、套主题、装外壳 |
| `src/components/shell/` | 外壳：dockview、顶部栏、菜单、分组标题与关闭（无页签切换、8 面板缓存淘汰与拖放分栏规则在 `panel-open.ts`，多栏右端叉与 ⌘W 决策在 `panel-close.ts`）；「打开」中介在界面这一侧（adr-022）：`open-service.ts` 挑插件、摆面板，`open-place.ts` 定放哪 |
| `src/components/settings/` | 设置对话框和各个分类；分类多的各占一个子目录：`plugins/`（已装的、市场、从地址安装、更新、Discord 正在收听）、`mcp/`、`environment/`、`codex/`、`agent/` |
| `src/components/` 根下 | 几处都用的小件：`tooltip.tsx` 悬停提示（`Tip`）、`collapse.tsx` 折叠、`agent-icon.tsx`、`clear-input-button.tsx` |
| `src/components/ui/` | shadcn 生成的基础控件，不手改（钩子拦；要改样子在 `motion.css` 按 `data-slot` 收窄，06-ui §1） |
| `src/components/projects/` | 项目设置对话框：环境变量、资源、留着的对话工作区（adr-031） |
| `src/components/library/` | 组件库窗口的页面（地址带 `?view=library`）：搜索、分类、活小样，点一下放到首页 |
| `src/components/permissions/` | 缺系统权限时的申请弹窗，和权限的图标、状态显示（设置里的「权限」也用） |
| `src/components/errors/` | 错误边界：渲染出错只坏那一块（根、每个面板、首页每一格各一层），出错经过记进运行日志；出错时的样子在 `fallbacks.tsx` |
| `src/components/drag/` | 拖组件时的影子层（地址带 `?view=drag`）：整屏、永远穿透，只画跟着鼠标的影子 |
| `src/components/island/` | 灵动岛的页面（地址带 `?view=island`）：顶上黑条、鼠标进出、岛上的格子 |
| `src/components/stage/` | 开关客户端时的形变舞台（地址带 `?view=stage`）：岛长成客户端、客户端缩回岛 |
| `src/components/pin/` | 固定在桌面上的小窗口的页面（地址带 `?pin=<面板>` 时 `main.tsx` 画它） |
| `src/components/desktop/` | 插件桌面卡片的页面（地址带 `?view=desktop&plugin=&card=`）：透明，整窗是插件的页面，悬停才露出插件名、拖动条和叉 |
| `src/panels/<面板>/` | 每个 dockview 面板一个目录：首页、`sessions/` 对话管理、`chat/` 对话（面板 id 是 `chat:<对话 id>`，同一种面板开多个，adr-017；`chat/workbench/` 是对话面板里层的工作台：会话插件的视图停靠在对话左右下，adr-023；`chat/attach/` 是输入框的附件、粘贴、拖进、「+」菜单和 @ 引用，adr-033）；`roles/` 「子代理」面板：角色、调用记录、对外派遣的连接和活单，adr-026、adr-036）；插件菜单项的面板都是 `plugins/plugin-panel.tsx` |
| `src/plugins/` | 外来插件在界面这一侧：插件的文字登记成词条、组件登记进登记处、菜单项变成面板、页面的 iframe（sandbox、主题消息）、把「打开」的目标送进面板页面的 `open-bus.ts`；设置里的「插件」分类在 `components/settings/plugins/` |
| `src/widgets/` | 组件登记处、组件格；`widgets/<组件>/` 每个组件一个目录，只交数据；`system/` 系统组件，`views/` 各种样子的画法 |
| `src/api/<模块>.ts` | 每个模块的接口调用，对着 server 的路由表写 |
| `src/i18n/` | 多语言：中英词条按模块分文件（`locales/`），`use-t.ts` 取翻译函数（docs/rules/14-i18n.md） |
| `src/hooks/` | 跨组件用的 React hook：`useEvents` 收推送、`useAction` 写操作、设置、更新 |
| `src/lib/` | 和界面无关的小工具：`http.ts` 唯一的请求出口、`query-keys.ts` 缓存键、主题变量推导、量帧 |
| `src/types/` | 全局类型（`window.deskmate`） |

## 坑

- **只能引用 `../server/src/contract/`**，不引 server 的别处，不引 Electron、不引 Node（`make check` 拦）。
- 纯逻辑（有测试的 `.ts`）用相对引用并带 `.ts` 后缀，测试直接用 Node 跑。
- 编译产物在仓库根的 `build/client/`。
- dockview 画的面板拿不到 App 的 props，从 `components/shell/shell-context.ts` 取。
- 数据一律经 react-query 取；组件里不直接 `fetch`，写操作用 `useAction`（docs/rules/15-api.md §8）。
- **插件给的字是外人写的**：按纯文本显示，不当 HTML。界面上取名字的地方都按词条键现翻，插件的文字由 `plugins/plugin-text.ts` 登记成词条（`pluginText:` 模块），别为插件另开一条「直接给文字」的路（组件库的分组名 `groupName` 是例外，本来就是文字）。
- **插件页面的地址一律用 contract 的 `pageUrl` 拼**（带上清单的 ui 目录），iframe 用 `plugins/plugin-frame.tsx`：同一个地址再次加载时 Chromium 会给旧页面，它按提交号重建、地址带版本。
