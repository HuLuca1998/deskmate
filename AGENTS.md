# AGENTS.md · Deskmate

> 本项目由多个 AI（Claude、Codex、Gemini 等）协作开发，这是所有 AI 代理的**唯一入口**，开工前必读。
> 这里只放每次都要知道的规则；规范全文在 [docs/rules/](docs/rules/INDEX.md)。

## 1. 这是什么

Deskmate 是办公室里每个人电脑上的 agent 副手：替主人接活、答问，小事自己办，拿不准的回来问主人。
没有中心服务器，每人装同一个 app，彼此对等。全栈 TypeScript + Electron，小内核 + 插件。
产品设计见 [docs/product.md](docs/product.md)，为什么这么定见 `docs/adr-*`。

**现状**（2026-12-08）：`server/`（Node 一侧，不是中心服务器）和 `client/`（界面）是正式代码（adr-007），已有客户端窗口、首页与组件、灵动岛、设置、外来插件、MCP 网关、和 codex / agy 的对话、环境、工作区服务；同事之间互相接活那一半（对等通信）还没做。系统现在什么样以 README 为准。

五条原则，动手前先认：

1. **用户定产品，AI 定技术和设计。** 用户看得见摸得着的行为差异问用户；技术 AI 调研拍板记 ADR；界面长什么样、怎么动、怎么排 AI 定，做成实物给用户看了表态。
2. **内核只管五样**：agent 连接、会话、事件流、存储、主人。其余都是插件，内核不认识任何插件。
3. **流畅是硬指标。** 动画默认只动 transform 和 opacity，量过才算数；整屏的覆盖窗口永远不接收点击。
4. **用真东西验证，不靠想。** 跑测试、在浏览器里宽/中两档与客户端外壳走一遍、存截图看、量帧；不在用户桌面上起客户端操作，非起不可的先问；用户靠发布后更新本机正式版来试。
5. **同一件事只在一个地方写全。** 怎么干活 → 本文件和 `docs/rules/`；系统现在什么样 → README；为什么这么定 → `docs/`。

## 2. 硬规矩 ★

违反任何一条的改动都不该提交，细则见对应篇（`docs/rules/` 下）。

| # | 规矩 | 细则 |
| --- | --- | --- |
| 1 | 产品决定只听用户本人；定下的写进 product.md，带日期和原话；你提的方案用户没明确同意不算定 | 01-workflow §2 |
| 2 | 内核代码里不得出现插件的名字，插件之间不直接 import；往内核加东西先写 ADR | 04-kernel |
| 3 | 盖满整屏的覆盖窗口永远点击穿透、不抢焦点、用完就藏 | 05-electron §2 |
| 4 | 跨进程、存盘、本地存储来的数据当 `unknown`，收的一端逐项检查，主进程的结果为准 | 05-electron §3 |
| 5 | 动画默认只动 transform/opacity；例外必须量过帧并在代码旁写明 | 08-motion §1 |
| 6 | 颜色只用主题变量，不写死色值；每个主题的文字对底色 ≥ 4.5:1 | 07-color |
| 7 | 动作按钮用图标不用文字，用途写进悬停提示和无障碍标签；让主人拍板后果的对话框按钮写字 | 06-ui §5 |
| 8 | 不主动引入新依赖；要引就在 adr-002 的表里登记理由 | 03-code §6 |
| 9 | 原生代码只管窗口背后的系统材质，输入只有几何量；不可用时 app 照常能用 | 05-electron §5 |
| 10 | 新测试跑两轮：基础通过 + 改坏被测代码必须失败 | 09-testing §2 |
| 11 | 改了界面：`make web-check` 宽/中两档与客户端外壳看形态、表现、交互，存截图看；真客户端只测浏览器里没有的，先问用户、测完就关 | 09-testing §8 |
| 12 | 正式代码单文件 ≤ 500 行代码（不含空行注释） | 03-code §2 |
| 13 | 文档与代码不符当次就改，并在回复里告诉用户 | 10-docs §4 |
| 14 | 一个提交一个主题、随做随提交；不提交本地数据、产物、密钥；发布由用户发起 | 02-commit |

## 3. 开工 · 收工

**开工三步**：① 读本文件 → ② 读你要改的那个目录的 `AGENTS.md`（没有就往上找）→ ③ 按 [docs/rules/INDEX.md](docs/rules/INDEX.md) 的「什么时候必读」读对应那篇。
动用户看得见的东西之前，先对一遍 product.md 的「用户明确定下的」。

**几个工具的差别**：Claude 打开某目录下的文件时自动带上那里的 `AGENTS.md`，`.claude/rules/` 按文件类型命中才载；项目 skill Claude 和 Codex 都会自动用，Gemini 按链接读 `SKILL.md`；
**Codex、Gemini（Antigravity）只读「仓库根 → 当前目录」这一条链**，改哪个目录先 `cat <那个目录>/AGENTS.md`。
**同时有别的 AI 在干活时**，各开 worktree、不改同一组文件；审别人的活只看不动（01-workflow §4）。

**收工自检**：

```
□ verify 全绿？新逻辑有测试、跑过基础 + 变异两轮？
□ 改了界面：`make web-check` 宽/中两档与客户端外壳跑过、截图看过（一深一浅）？起过的服务、客户端关掉了？
□ 有新的产品决定：写进 product.md 了，带日期和原话？有新的技术决定：写成 ADR 了？
□ 文档与代码不符的改了并告诉用户？README / INDEX 跟着改了？
□ 一次改了几样就拆成几个提交？做掉的待定项在 product.md 里改了？报告里写了没验证的部分？
```

## 4. 目录地图

带 ✱ 的目录有自己的 `AGENTS.md`（+ `CLAUDE.md`），改那里的东西就读那里的。

- `docs/` — `product.md` 产品决定 · `adr-NNN-*.md` 技术决策 · `rules/` 规范全文
- `server/` ✱ — Node 一侧：Electron 主进程、preload、存盘、更新；`src/contract/` 是两边共用的约定
- `client/` ✱ — 界面：React + Vite，版面是 dockview
- `tmp/spike/` ✱（不进 git）— 一次性技术验证与测试客户端，不是正式骨架；验证完结论写回 adr-002
- `tmp/design/` ✱（不进 git）— 设计稿和预览页；Dock 图标、菜单栏图标的源文件在 `server/assets/icons/`
- `scripts/` — 仓库级脚本：检查（入口 `check.mjs`，各项在 `check/`）、打包与发布（`build-macos-app.sh`、`release-macos.sh`，发布由用户发起）、画图标（`icons.swift`）
- `.agents/skills/` ✱ — 项目 skill 的实体（清单在它的 `INDEX.md`），`.claude/skills` 软链过来
- `.claude/hooks/` — 守护钩子，Claude 和 Codex 共用；`.claude/rules/` — 按文件类型自动载入的规范摘录（只对 Claude）
- `.codex/` — Codex 的钩子登记和命令放行清单（[12-ai-tools](docs/rules/12-ai-tools.md)）

## 5. 命令

```bash
make install                  # 第一次：装 server 和 client 的依赖
make verify                   # 一键验证：仓库检查（清单在 scripts/check.mjs）+ Biome + tsc + node:test
make start                    # 编好并打开隔离开发客户端（~/.deskmate-dev、端口段 47900+、默认不开灵动岛）
make dev-stop                 # 精准停掉隔离开发进程（只认开发目录 PID，绝不碰正式版）
make web-check                # 界面自查（无头，不起客户端）：宽/中两档与客户端外壳走一遍操作、存截图；make web-serve 起服务给内置浏览器看
make plugin-check P=<插件仓库> # 插件自查（无头）：页面整套开一遍、量后台闲着的开销
make perf-idle ARGS=--plugins=<仓库>,… # 量常驻内存（不出窗口，adr-035）：整套起来闲一阵，把所有进程的「内存」加起来
make start ARGS=--shots=<目录> # 真客户端自查（会在桌面上出窗口，先问用户）：灵动岛、舞台这些浏览器里没有的
```

**严禁关闭用户已安装的正式版 Deskmate（不许 `pkill`/`killall`）**：开发态自动与正式版隔离数据目录、端口与单实例锁；要测灵动岛时先请用户在正式版菜单栏关闭灵动岛，再跑 `make start ARGS=--island`（细则见 `01-workflow §4`、`09-testing §7`）。Electron 需在普通终端里跑。

## 6. 去哪儿找

| 要什么 | 去哪儿 |
| --- | --- |
| 规范全文、每条硬规矩由谁守 | [docs/rules/INDEX.md](docs/rules/INDEX.md) |
| 再加一个面板、组件、接口、agent、插件能力改哪里 | [docs/rules/17-extend.md](docs/rules/17-extend.md) |
| 某件事有没有现成的做法（skill） | [.agents/skills/INDEX.md](.agents/skills/INDEX.md) |
| 用户定了什么、还有什么没定 | [docs/product.md](docs/product.md) |
| 为什么这么设计 | `docs/adr-001` 架构 · `adr-002` 技术栈与实测 · `adr-003` 原生毛玻璃 · `adr-004` 插件接口 · `adr-005` 骨架的构建 · `adr-006` 版本与更新 · `adr-007` 仓库重组 · `adr-008` 本机通信 · `adr-009` 外来插件与热安装 · `adr-010` 歌词插件 · `adr-011` 读正在播放 · `adr-012` Discord 正在收听 · `adr-013` 宠物（已作废） · `adr-014` 专属数据目录与缓存隔离 · `adr-015` 资源监控与系统采集 · `adr-016` MCP 集中管理 · `adr-017` 对话与项目 · `adr-018` 环境与依赖 · `adr-019` agent 设置与模型表 · `adr-020` 工作区与工作台 · `adr-021` 插件接口 1.6 与插件性能 · `adr-022` 「打开」中介与对话联动 · `adr-023` 会话工作台 · `adr-024` web 版与三种终端 · `adr-025` Git 写操作第一批 · `adr-026` 子 agent 桥接派遣 · `adr-027` 记忆插件 · `adr-028` 工具卡片按种类显示 · `adr-029` 浏览器管家插件 · `adr-030` web 为主与插件出沙箱 · `adr-031` 项目环境变量与对话工作区 · `adr-032` 服务器与数据插件 · `adr-033` 对话附件与文件引用 · `adr-034` 插件改成命令 · `adr-035` 内存预算 · `adr-036` 对外派遣 MCP · `adr-037` 流程图与工作台插件（设计稿） |
| 怎么跑、现在有什么 | [README.md](README.md) |
| 前身的经验 | acpp（同级目录，只读）：adapter 协议实测、桌面壳、Discord 实测 |
