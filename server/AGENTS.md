# server/ · Node 一侧（Electron 主进程）

**不是中心服务器**（product.md 第 2 条：没有中心服务器）。这里是本机 app 的 Node 那一侧：窗口、跨进程、存盘、更新，以后的内核、插件、系统接入（读播放器之类）也在这里。
界面在 `../client/`。为什么这么分见 [adr-007](../docs/adr-007-仓库重组与客户端框架.md)。

## 目录

| 目录 | 管什么 |
| --- | --- |
| `src/index.ts` | 入口：起窗口、接跨进程、退出 |
| `src/windows/` | 窗口（客户端窗口、应用菜单） |
| `src/ipc/` | 跨进程消息的主进程一头 |
| `src/store/` | 存盘（用户数据目录里的 JSON 文件） |
| `src/update/` | 版本检查与一键更新（adr-006） |
| `src/preload/` | 沙箱里的 preload，只交出 `window.deskmate` |
| `src/selfcheck/` | 自查：存窗口画面、量帧 |
| `src/contract/` | **和界面共用的约定**：跨进程消息的形状和检查、设置、主题表、更新状态。只放纯函数，不引 Electron、不引 Node（`make check` 拦） |

## 坑

- 相对引用带 `.ts` 后缀，只引类型的写 `import type`；不用 enum、构造函数参数属性（测试直接用 Node 跑 `.ts`，adr-005 §5）。
- preload 在沙箱里，不能 import 自己的文件：频道名写死，类型由 `contract/ipc.ts` 的 `Channel` 管。加频道要改三处：`contract/ipc.ts`、preload、`ipc/`；收的一端在 `contract/ipc-checks.ts` 加检查和测试。
- 编译产物在仓库根的 `build/server/`；界面在 `build/client/`，窗口按「编好的主进程文件」的相对位置找它们，打进 `.app` 后相对位置不变。
- 「是不是打包版」看有没有 `build-info.json`，不用 `app.isPackaged`。
- 存盘文件名带版本号（`settings-v1.json`），改了形状就升版本。
- 更新的测试起本地 HTTP 服务、用 `ditto`，只在 macOS 上跑得了。

## 命令（在仓库根跑）

`make build`、`make start`（加 `ARGS=--shots=<目录>` 自查、`ARGS=--apply-update` 走一遍更新）、`make test`、`make app` 打包。Electron 在 AI 工具的命令沙箱里起不来，要在终端面板里跑。
