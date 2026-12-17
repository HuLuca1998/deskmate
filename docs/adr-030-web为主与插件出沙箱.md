# ADR-030 · web 为主、插件出沙箱、主项目只留 ACP：重构计划

- **日期**：2026-12-11（§8～10 同日补：product.md 第 140 条点名的三件）
- **状态**：已定，分期做（§7）；每期做完在本文补记
- **起因**：[product.md](product.md) 第 135～139 条（2026-12-11）。一句话：现在的 app 很多功能只有起真客户端才测得到，用户不许 AI 操作客户端，这些功能就等于没人测；插件沙箱又让主项目替插件写了一大堆转发
- **推翻**：[adr-009](adr-009-外来插件与热安装.md) §3、§5 的沙箱与 `deskmate-plugin://` 协议、§6 的「外来插件更严」里靠沙箱的部分；[adr-013](adr-013-宠物接口与动作系统.md) 整篇；[adr-020](adr-020-工作区与工作台.md) §3 的按项目授权；[adr-024](adr-024-web版与三种终端.md) §5 的插件子域（改成 §4.2 的做法）；[adr-021](adr-021-插件接口1.6与插件性能.md) 里只为沙箱存在的几条（代发、按权限推送）
- **不变**：adr-016 的 MCP 网关与登记表；adr-017 的对话；adr-008 的本机 HTTP 与令牌；adr-024 §3 的三种终端界面、§4 的同源发界面
- **补记（2026-12-17）**：§4.1 的「每个插件一个常驻 Node 进程」被 [adr-034](adr-034-插件改成命令.md) 推翻（插件改成命令，没有常驻进程）；§10 的开销目标被 [adr-035](adr-035-内存预算.md) 的硬预算取代
- **怎么定的**：Claude 读了服务端装配、插件宿主、SDK、五个插件的清单，对照 acpp（Go 后端独立进程 + 浏览器即全部功能，Electron 壳约 1200 行）后定

---

## 1. 决定

**后端是一份不认识 Electron 的 Node 服务（core），web 是主入口。** Electron 只是装在跑服务那台 Mac 上的外壳，给灵动岛、桌面卡片、固定小窗三样系统窗口。插件是主人身份的 Node 进程。主项目只留四块：

| 块 | 内容 |
| --- | --- |
| ACP | 对话、各家 agent、会话、项目、主人、角色与目标、环境与依赖、codex 设置、MCP 网关 |
| 底座 | 接口与推送、存盘、设置、主题、更新、命令行、界面外壳、首页和组件框架、版面 |
| 插件宿主 | 装、更新、卸载、审批，起停插件进程，登记菜单、组件、视图、设置、工具 |
| 外壳 | 三样窗口、菜单栏、系统权限页；只在 Electron 里有 |

```
浏览器（本机 / 手机 / 同事）──HTTP + WS──►  core（Node）  ◄── Electron 外壳（可选，同进程装载 core）
                                            ├─ ACP
                                            ├─ 底座
                                            └─ 插件宿主 ──stdio JSON-RPC──► 插件进程（Node，主人身份）
```

---

## 2. 现在为什么难测（2026-12-11 查）

| 测不到的 | 为什么 |
| --- | --- |
| 网页里的后端不是真的 | 客户端走 `index.ts` 装配，网页走 `headless/services.ts` 的内存假服务，两份越走越不一样 |
| 插件页面、插件后台 | 页面是 `deskmate-plugin://`，后台跑在隐藏的 Electron 窗口里，浏览器够不着 |
| 灵动岛、桌面卡片、固定小窗 | 系统窗口，只能起真客户端；为此写了 5200 行真客户端自查 |

---

## 3. core 与外壳

- **一份装配**：`createCore(host)` 起全部服务和接口。外壳把 Electron 的那几样交进来；纯 Node 入口交空的。`headless/services.ts` 的内存假服务删掉，测试也用 `createCore`，只是数据目录给临时的、agent 可以换成假的。
- **host 给的东西**（`CoreHost`）：密钥怎么加密（钥匙串 / 文件）、选文件夹和在访达中显示、桌面（窗口一组接口，没有就是 `undefined`）、日志。
- **两个入口**：`server/src/serve.ts` 纯 Node（局域网部署、开发、测试都用它）；`server/src/index.ts` Electron 外壳，装同一个 core，再开三样窗口。外壳现在不拆成两个进程：灵动岛和客户端互相缩放的动画编排要在同一进程里拿到窗口，测试的收益前面几步已经拿到。
- **能力表代替 `window.deskmate`**：`app.capabilities` 回 `{ desktop: boolean, … }`，界面按它藏入口。没有桌面时相关接口回 `unavailable`。
- **机器守边界**：`make check` 拦「`windows/`、`shell/` 和 `index.ts` 之外 import electron」。
- **开发像 acpp**：`make dev` 在后台起纯 Node 服务（`~/.deskmate-dev`，端口 47900 起）和 Vite 热更新，浏览器就是全部功能。

---

## 4. 插件 2.0

### 4.1 进程

- 清单的 `main` 是 Node 的 ESM 文件。宿主起 `node runner.js <插件目录>`（Electron 里用自带的二进制加 `ELECTRON_RUN_AS_NODE=1`，纯 Node 里用 `process.execPath`），runner 建好 `ctx`、import 插件、调 `activate(ctx)`。
- 宿主和插件之间是 stdio 上的 JSON-RPC（一行一条），和 MCP 一样的传法。
- **主人身份、不设限**：`fs`、`child_process`、`fetch` 都能直接用；`cwd` 是插件目录。
- 停用：发 `dispose`，最多等 3 秒，`SIGTERM`，再 1 秒 `SIGKILL`。崩了按 1 / 5 / 30 秒重启三次，第四次停在出错（沿用 adr-021 B7）。更新：停、换目录、起。
- 活着没有靠 `ping`，不再往页面里 `executeJavaScript`。

### 4.2 页面

- 由同一个 HTTP 服务发：`/plugins/<id>/<路径>`。本机、局域网一样能开。
- 主界面用 `sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads"`（**不给** `allow-same-origin`）的 iframe 装它：来源是不透明的，读不到主界面的令牌、存储和 DOM。插件页面显示网上来的内容（歌词、网页标题）出了 XSS，也只伤到它自己。
- 页面和自己的后台说话：页面 SDK（`/plugins/_sdk/page.js`）经 postMessage 交给主界面，主界面用自己的令牌调 `pluginsCall` 转给插件进程；插件 `emit` 的消息走推送 `plugin.message`，主界面再 postMessage 给这个插件开着的页面。**这一条通用转发是主项目唯一为插件页面写的代码**，不随插件的功能增长。
- 页面用不了 `localStorage`（不透明来源），要存东西经后台。

### 4.3 `ctx` 只剩这些

| 给谁 | 能力 |
| --- | --- |
| 都有 | `id`、`dir`、`dataDir`、`cacheDir`、`mode`（`"normal"` / `"test"`）、`log`、`settings`（get / set / onChange） |
| 后台 | `widgets.update`、`desktop.open/close`（没外壳时不做事）、`tools.register`、`receipts.handle`、`context.provide`、`projects.get/list`（带项目的绝对路径）、`handle(方法, fn)` 接页面的调用、`emit(主题, 数据)`、`onPresence`、`onDispose` |
| 页面 | `call(方法, 参数)`、`on(主题, fn)`、`theme` / `onTheme`、`ui.visible/frame`、`view`（会话插件的对话和项目）、`open(目标)` |

拿掉的：`http`（直接 `fetch`）、`media`、`system`、`pet`、`workspace`、`git`、`data`、`cache` 两个存储（直接用 `dataDir`、`cacheDir`；设置里「清缓存」就是删 `cacheDir` 再通知插件）。

### 4.4 清单 2.0

- `engines.deskmate` 写 `^2.0`。1.x 的插件不兼容，列表里标「要更新」，不起。
- `permissions` 只剩和 agent 有关、要主人知道的：`tools`、`context`、`freeTools`。`hosts`、`media`、`pet`、`systemMonitor`、`workspace`、`dataQuota` 删掉。
- `contributes` 照旧：`menu`、`widgets`、`desktop`、`settings`、`views`、`opens`、`mcp`。`mcp` 只用来声明现成的外部 MCP 程序（product.md 第 89 条）；插件自己的工具走 `ctx.tools`。`keepAlive` 删掉：要常驻的事插件后台自己做。
- **审批卡如实写**：「这个插件能以你的身份读写这台电脑上的文件、运行程序、联网」，加上来源、提交号、要起的外部 MCP 命令、免问的工具。

### 4.5 搬出主项目的

| 现在在主项目 | 去哪 |
| --- | --- |
| 工作区：文件、监听、Git 读写、按项目授权（约 3200 行） | 工作区插件后台直接做；授权整套删掉 |
| 资源监控的采集（约 900 行） | 资源监控插件 |
| 正在播放（约 300 行） | 歌词插件 |
| Discord 正在收听（约 700 行） | 先留在主项目，单独一期再搬 |
| 宠物（宿主、界面、清单、规范、skill） | 删掉 |
| 沙箱转发：隐藏窗口、代发、协议、按权限推送（约 2300 行） | 删掉 |

---

## 5. 测试：在主人无感的情况下测完

| 层 | 测什么 | 怎么跑 |
| --- | --- | --- |
| 单元 | 规则、校验、推导 | `node:test`，`make verify` |
| 接口 | 每个模块的真装配 | `createCore` + 临时目录，假 agent 或真 agent |
| 浏览器自查 | 全部功能、三种尺寸、深浅主题 | `make web-check`：后台起 `serve.ts`（临时目录、随机端口），装上本机的插件仓库，无头 Chromium 走一遍、存截图、量帧 |
| 插件自查 | 任何一个插件 | `make plugin-check P=<插件目录>`：装进一个临时的 core，按清单把每个菜单页、组件、桌面卡片页、视图开一遍，调一遍每个工具，存截图 |
| 外壳 | 窗口规则 | 假窗口对象测规则（整屏窗口永远穿透之类）；灵动岛的真实效果以后再说（product.md 第 138 条） |

**无感**：不起 Electron、桌面上什么都不出现；数据放临时目录、端口随机，不碰正式版；测完杀进程、删目录。插件拿到 `ctx.mode === "test"` 时不做动系统的事（控制播放、发通知、改剪贴板），换成假的——这条写进插件规范，插件自查检查它。真 agent 照常用（用户说额度没关系）。

---

## 6. 放弃的方案

| 方案 | 为什么不用 |
| --- | --- |
| 插件页面走 `<id>.localhost` 子域（adr-024 §5） | 局域网里别的设备解析不了 |
| 每个插件一个端口 | 局域网要开一串端口 |
| 插件页面和主界面同源 | 页面里显示的网上内容出 XSS 就能拿到主令牌、操作整个 Deskmate |
| 现在就把外壳拆成两个进程 | 测试收益前面几步已经拿到；灵动岛的动画编排要重写 |
| 插件跑在 `utilityProcess` | 依赖 Electron，纯 Node 服务里没有 |
| 留着沙箱、继续加转发 | 插件每要一样新能力就改主项目、升接口版本，十天升到 1.12；而且清单能声明 stdio 命令以后，沙箱已经挡不住有心的作者 |

---

## 7. 分期

每期：`make verify` 全绿 + 相关的浏览器自查 + 提交，再下一期。

1. **宠物清干净**：服务、接口、契约、界面、清单的 `pet`、规范、skill、设计稿入口。
2. **core 一份装配**：`createCore`、`serve.ts`、能力表、`make dev`；`headless/services.ts` 删掉，自查改用真装配。
3. **插件 2.0 宿主**：看护器（§9）、runner、页面路由、通用转发、页面 SDK、清单 2.0、审批卡；沙箱那一摞删掉。
4. **插件迁移**：五个插件改成 2.0；工作区、资源监控、正在播放搬出主项目。
5. **自查补全**：`make web-check` 覆盖全部功能，`make plugin-check`；真客户端自查里浏览器能测的迁过来，其余删掉。
6. **配色**：参考 Claude 客户端重做主题（交给 Gemini，07-color 的对比度照守）。
7. **规范整理**：16-plugins、17-extend、04-kernel、05-electron、09-testing、README、AGENTS 跟上。

和这几期并行：**更新小包**（§8，只动 `modules/update/` 和打包发布脚本，交给 Codex）；**去开销**（§10）跟着第 2～4 期做，第 5 期量。

---

## 8. 更新少下载（product.md 第 140 条）

**现在**：每次发整个 `.app` 的 zip，0.3.5 是 125 MB，其中 Electron 框架占九成以上，它几个月才变一次。

**改成两种包**，发布时都上传：

| 包 | 内容 | 什么时候用 |
| --- | --- | --- |
| `Deskmate-<版本>-darwin-<arch>.zip` | 整个 `.app`（照旧） | 新装；外壳变了；小包装失败时退回 |
| `Deskmate-<版本>-app.tar.gz` | 只有 `Contents/Resources/app`（编好的 server、client、运行依赖、图标、build-info） | 外壳相同时（几 MB） |

- 发布再传一个 `Deskmate-<版本>-manifest.json`：`{ version, electron, arch, shell, app: { name, size, sha256 }, full: { name, size, sha256 } }`。
- 查到可安装的新版时读一次 manifest，预告包类型和字节数，安装时复用。两边都有外壳指纹 `shell` 时，指纹相同才下小包。老发布或老安装缺指纹时，退回比较本机 `process.versions.electron` 和 manifest 的 `electron`。没有 manifest 就下整包。两种包都校验 sha256。
- Info.plist、Dock 图标和 media-control 都在 app 目录外，Electron 版本相同也可能要换。签名前对外壳算 SHA-256，排除 app 目录、签名目录和主 Info.plist 的两个版本号。
- 小包怎么装：解到缓存目录，查形状（有 `package.json` 和 `server/index.js`），把 `.app/Contents/Resources/app` 原子换掉（旧的挪开、新的挪进、失败挪回），同步 Info.plist 的两个版本号，再 `codesign --force --deep --sign -` 重签 ad-hoc（换了资源，原来的签名封条对不上），然后照旧退出拉起。
- 局域网部署的纯 Node 服务（`serve.ts`）用同一个小包更新。
- 下载照旧断点续传。

## 9. 进程管好（product.md 第 140 条）

core 起的子进程有三类：agent（ACP）、外部 MCP 程序、插件后台。以前各管各的。改成一个**看护器**（`server/src/supervisor/`），三类都经它起：

- **登记**：每个子进程有名字、命令、类型、状态（起来中 / 在跑 / 重启中 / 停了 / 出错）、pid、起了几次、最后一次退出原因和 stderr 末尾 20 行。`GET /api/processes` 列出来，设置里能看。
- **掉了自动拉起**：意外退出按 1 / 5 / 30 秒退避重启，3 次后停在「出错」，主人能手动重启；跑满 60 秒算稳定，计数清零。agent 会话进程不自动拉起（会话断了由对话那一层决定要不要重连），但会登记。
- **退出一定关干净**：子进程都在自己的进程组里起（`detached: true`），停的时候对整个组发信号：SIGTERM，等 3 秒，SIGKILL。core 退出（`SIGINT`、`SIGTERM`、Electron 的 `before-quit`、未捕获异常）都走同一个 `shutdown`。
- **上次没关掉的，下次起来清掉**：在跑的子进程 pid 和启动时间写进数据目录的 `run/children.json`；core 起来时读它，pid 还在、启动时间也对得上的整组杀掉。只认这个文件里的，不按名字杀，绝不碰正式版。
- **插件进程的 stdio 断了就当它退出**，不再靠 ping。

## 10. 去掉非必要的开销（product.md 第 140 条）

**2026-12-11 量的正式版（0.3.5，客户端藏着，灵动岛开着，五个插件）**：主进程 230 MB、空闲 CPU 1.5～2.3%、**每秒约 1400 次唤醒**；另有 4 个渲染进程共约 400 MB（客户端、灵动岛、插件后台的隐藏窗口），一个常驻的 perl（正在播放）。合计约 760 MB。

**原则：没人看就不干活。**

| 开销 | 改成 |
| --- | --- |
| 每个插件后台一个隐藏的 Chromium 窗口 | Node 进程（§4.1），一个约 40 MB 而不是 100 MB |
| 正在播放的常驻采集、资源监控的定时采集 | 搬进插件（§4.5）；插件只在有页面或组件在看时采（`onPresence`），没人看就停 |
| 组件库窗口、舞台窗口、拖影窗口开机就建好 | 第一次要用时再建，用完 60 秒没再用就销毁 |
| 推送流每 15、20 秒一次的 ping | 只在有连接时跑 |
| 界面不可见时还在跑的轮询和动画 | 页面 `visibilitychange` 藏起来就停 |

**目标**（第 5 期量，写进补记）：空闲时 core 主进程 CPU < 0.1%、唤醒 < 20 次/秒；没有窗口在显示时不留渲染进程（灵动岛开着时只有它一个）；开五个插件总内存比现在少一半以上。量法：`make perf-idle` 起纯 Node 服务装上五个插件，空闲 60 秒，用 `ps` 和 `top -stats idlew` 记数。

## 11. 接受的代价

- 插件装上即全权，把关只剩审批卡。
- 1.x 插件全部不兼容，五个插件的后台要改写。
- 插件页面用不了 `localStorage`。
- Discord 正在收听晚一期才搬出去，这期间主项目还留着它。

## 12. 还没验证的

- 打包版里用 Electron 自带的二进制当 Node 跑插件（MCP 桥已经这么做，插件的长驻进程还没试）。
- 不透明来源的 iframe 里，插件页面原来用到的浏览器能力（`EventSource`、Worker、`fetch` 自己的静态文件）都还能用。

---

## 补记 · 第 2 期做完（2026-12-11）

- `server/src/core/create.ts` 的 `createCore(host)` 是唯一的装配，`core/host.ts` 列出外面交进来的东西。Electron 外壳（`index.ts`）、纯 Node 入口（`serve.ts`）、接口测试（`testing/core.ts` 的 `testCore()`）都调它。`headless/services.ts` 和三个内存版服务删掉，`headless/` 改名 `testing/`。
- 外壳才有的搬进 `shell/`：钥匙串、系统权限、选文件夹框、插件沙箱（第 3 期删）。`make check` 拦 `index.ts`、`windows/`、`shell/`、`preload/`、`selfcheck/` 之外 import electron。
- 纯 Node 里起一整套约 20 毫秒（`core/create.test.ts`）。
- **测试态**（`mode: "test"`）：设 `DESKMATE_MODE=test`，子进程也看得到；`env/jobs.ts` 的 `runCommand` 这时不跑 brew、npm、xcode-select，只记一行；Codex 设置页读写临时目录里的样例配置；不读正在播放、不连 Discord。
- **局域网**：`serve.ts --lan` 听 `0.0.0.0`。Host 检查放宽到 IP 字面量和 `*.local`，令牌照样要；推送的来源检查改成「和 Host 同源」。令牌现在每次启动换一个，固定令牌和多人身份放到对等通信那一期。
- 同一个数据目录上已经有一个在跑（看 `runtime.json` 的 pid），`serve.ts` 不起第二个。
- 能力表（`app.capabilities`）还没做，界面仍按 `window.deskmate` 判断；放到第 5 期和界面一起改。

## 补记 · 插件 2.0 的细节（2026-12-11，盘点五个插件之后定）

盘点结果：五个插件的页面大量直接调 `ctx.data`、`ctx.cache`、`ctx.media`、`ctx.system`、`ctx.workspace`、`ctx.git`、`ctx.http`；页面和后台之间靠 `broadcast` / `onMessage` 互相说话（memory 拿它做 RPC）；页面一律 `import { connect } from "/__deskmate/sdk.js"`。据此把 §4.3 定细：

**后台的 `ctx`**（runner 建，经 stdio 和宿主说话）

| 成员 | 说明 |
| --- | --- |
| `id`、`dir`、`dataDir`、`cacheDir`、`mode`、`apiVersion` | `mode` 是 `"normal"` / `"test"` |
| `log(...)` | 进宿主日志；`console.log` 也被 runner 改到 stderr，stdout 只走协议 |
| `settings.get/set/onChange` | 同 1.x |
| `data`、`cache` | 名字和 1.x 一样（`get/save/read/write/onChange`，`cache.clear/onCleared`）；**仍存在宿主的 PluginState**，经 RPC 读写，已有的数据不用迁 |
| `http.fetch` | runner 用 Node 自己的 `fetch` 实现，回的形状同 1.x；不再经宿主代发、不再查 `hosts` |
| `widgets.update`、`desktop.open/close` | 同 1.x |
| `tools.register`、`receipts.handle`、`context.provide` | 同 1.x，形状不变 |
| `projects.list/get` | 带项目的绝对路径（工作区插件自己读文件、跑 git） |
| `open(target)` | 同 1.x 的「打开」中介 |
| `handle(method, fn)` | 接页面的 `call` |
| `broadcast(topic, data)` / `onMessage(topic, fn)` | 和页面互发消息，名字沿用 1.x |
| `onPresence(fn)` | 有没有页面开着、露着：没人看就停采集 |
| `onDispose(fn)` | 停用前最多等 3 秒 |

**页面的 `ctx`**（`/__deskmate/sdk.js`，路径不变，页面的 import 不用改）

`id`、`apiVersion`、`call(method, params)`、`broadcast` / `onMessage`、`settings.get/set/onChange`、`theme()` / `onTheme`、`ui.visible/onVisibility/frame/onFrame`、`view`、`open(target)` / `onOpen(fn)`。
另有 `data`、`cache`（和后台读写同一份）、`desktop.open/close`、`media`（见下一条补记）。页面里**没有** `http`、`system`、`workspace`、`git`：要什么经 `call` 找自己的后台。

**一张转接表**（`server/src/plugins/bridge.ts`）：后台经 stdio、页面经父页面转来的 HTTP，调的是同一张表，每个方法标明谁能调。宿主推给插件的（设置变了、数据变了、缓存清了、`broadcast`）后台收 RPC 通知，页面收推送流里的 `plugins.event`。

**`broadcast` 怎么走**：页面发的给后台和这个插件开着的其他页面；后台发的给全部页面。发的那个页面自己不收。

**页面怎么装**：`PluginFrame` 的 iframe 指向 `<服务地址>/plugins/<id>/<ui>/<页面>`，`sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads"`。页面是不透明来源，所以 `/plugins/*` 和 `/__deskmate/*` 回 `Access-Control-Allow-Origin: *`（模块脚本要 CORS）。这两个路径**不要令牌**：插件代码来自公开的仓库，不是秘密；页面能做的事都经父页面转，父页面用自己的令牌、只转给这个 iframe 对应的插件。

**父页面的转发**（`client/src/plugins/plugin-frame.tsx`，主项目为插件页面写的唯一一段）：只认 `event.source === 这个 iframe` 的消息，一律转成 `POST pluginsRelay {id, method, params, frame}`（服务端按转接表查页面能不能调）；推送里的 `plugins.event`（带 `id`）只转给这个插件的 iframe。iframe 露没露着经 `pluginsPresence` 报上去，后台的 `onPresence` 据此知道有没有人在看。（定稿取代 §4 里 `pluginsCall` / `plugin.message` / `/plugins/_sdk/page.js` 的写法：页面 sdk 路径仍是 `/__deskmate/sdk.js`。）

**桌面卡片窗口**：Electron 窗口加载客户端自己的一页（`?view=desktop&plugin=<id>&card=<卡片>`），那一页里放 `PluginFrame`，转发和主界面同一份；浏览器里开同一个地址也能看。


## 补记 · 第 3、4 期做的时候改定的（2026-12-11）

- **正在播放留在主项目**（改 §4.5 那一行）：自带的正在播放组件和 Discord「正在收听」都要它，搬走就得起两份 media-control。
  插件两边都有 `ctx.media`，形状同 1.x（`now / onChange / control / seek / positionAt`）；`onChange` 第一次登记才收推送，插件停了就退订。整台电脑只一个 media-control 进程。
- **推送确认框由工作区插件自己画**（改 product.md 第 123 条里「Deskmate 自己画」那句 Claude 的理解）：宿主不再认识 git，画不了「要推哪些提交、改了哪些文件」。
  框的内容和按钮照第 123、124 条不变：左提交右文件树、按钮写字、强制推送在下拉里且要第二步确认；推送前重新核对远端、不跑 pre-push 钩子这两条护栏跟着搬进插件。
- **插件进程拿到自己的目录和运行模式**：插件后台和清单里的 stdio 命令都带 `DESKMATE_PLUGIN_DATA_DIR`、`DESKMATE_PLUGIN_CACHE_DIR`（和后台 `ctx.dataDir` / `cacheDir` 同一处）与 `DESKMATE_MODE`（`normal` / `dev` / `test`），宿主给的排在最后、清单盖不掉。
  起因：浏览器管家的 hub 固定听 47981、令牌写在 `~/.deskmate`，开发版和自查会撞上正式版那一份。插件按这几个变量分开，正式版照旧 47981。
- **`keepAlive` 留着**（改 §4.4「删掉」那句）：浏览器管家的 hub 要插件开着就起，插件后台再起一份等于两套生死管理；看护器已经管着它。
- **`make plugin-check P=<插件仓库>`**（§5 的插件那一半）：测试态服务装上本机的插件仓库，无头浏览器开菜单页（三种尺寸）、桌面卡片（含大窗口）、工作台视图、组件库，深浅两套；
  查载进来有内容、没有没接住的错、转调没回错，再量后台闲着 5 秒的开销。测试态 `--seed=media` 放一首假的正在播放，歌词插件会真去查词。
- **系统采集整套进了资源监控插件**：主项目删掉 `system-monitor/` 和接口（约 1800 行）。

## 补记 · 进程管好做到哪了（2026-12-11）

- **掉线自动拉起**：插件后台、MCP 下游共用一个退避（`server/src/supervisor/restart-policy.ts`）：十分钟里第 1、2、3 次出错等 1 / 5 / 30 秒再起，第 4 次停在「出错」等主人；主人手动开启、重启时从头数。
  和 §9 原文不同：不是「跑满 60 秒清零」，而是只数十分钟内的出错。MCP 这一条推翻 [adr-016](adr-016-MCP集中管理.md) 补记里的「出错不自动重试」；缺密钥不重试。agent 进程照旧不自动拉起。
- **列出来**：接口是 `GET /api/v1/app/listProcesses`（不是 §9 写的 `/api/processes`），回本体加看护器手里的子进程（含最近退掉的），内存和累计 CPU 是问的那一刻一次 `ps` 量的；界面上的 CPU 占用按相邻两次采样算。设置里的「服务」页把它画出来，插件和 MCP 行能点重启。
- **闲着的开销**（`serve.ts --test`，不开页面，量 30 秒）：本体和自查插件的后台都是 0 毫秒 CPU（`ps` 的精度 10 毫秒）；五个自研插件各自闲 5 秒都在 0～0.2%（`make plugin-check` 量的）。

## 补记（2026-12-17）：插件接口 2.2.0——页面知道自己是不是开在客户端里

起因是工作区插件文件树的右键「用默认应用打开」「在访达中显示」（用户 2026-12-15，product.md 第 146 条）：插件后台直接用 `open` / `open -R`，动的是跑服务那台电脑的桌面。从局域网另一台设备的浏览器点下去，访达会在主人的 Mac 上弹出来；第 117 条定过这类东西「只客户端有」。可插件页面原来分不出自己开在哪。

- 父页面推给插件页面的主题消息多带一个 `client`（`client/src/plugins/plugin-frame.tsx`，取 `lib/platform.ts` 的 `isDesktop`）。
- 页面 sdk（`server/src/plugins/page-sdk.ts`）多一个只读的 `ctx.inClient()`，同时在页面的 `<html>` 上标 `data-shell="client|web"`。还没收到主题、旧宿主不发，都按 `false`——宁可少给入口。
- 只加不改，升次版本号 2.2.0；`engines.deskmate` 写 `^2.1` 的旧插件照常装、照常跑。
- 自查用的 `?shell=desktop` 也会让 `inClient()` 为真：它本来就是让无头自查走客户端那条分支的开关。这里管的是入口摆在哪（产品上的「只客户端有」），不是一道安全边界；插件出沙箱以后后台本来就以主人身份跑（§4）。
