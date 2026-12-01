# client/ · 界面

React + Vite，版面是 dockview（product.md 第 35 条）。主进程在 `../server/`。为什么这么分见 [adr-007](../docs/adr-007-仓库重组与客户端框架.md)。

## 目录

| 目录 | 管什么 |
| --- | --- |
| `src/main.tsx` `src/app.tsx` | 入口：取设置和版面、套主题、装外壳 |
| `src/components/shell/` | 外壳：dockview、顶部栏、菜单 |
| `src/components/settings/` | 设置对话框和各个分类 |
| `src/panels/<面板>/` | 每个 dockview 面板一个目录（现在只有首页） |
| `src/widgets/` | 组件登记处、组件格；`widgets/<组件>/` 每个组件一个目录，只交数据 |
| `src/hooks/` | 跨组件用的 React hook（设置、更新） |
| `src/lib/` | 和界面无关的小工具：主题变量推导、量帧、减少动态效果 |
| `src/types/` | 全局类型（`window.deskmate`） |

## 坑

- **只能引用 `../server/src/contract/`**，不引 server 的别处，不引 Electron、不引 Node（`make check` 拦）。
- 纯逻辑（有测试的 `.ts`）用相对引用并带 `.ts` 后缀，测试直接用 Node 跑。
- 编译产物在仓库根的 `build/client/`。
- dockview 画的面板拿不到 App 的 props，从 `components/shell/shell-context.ts` 取。
