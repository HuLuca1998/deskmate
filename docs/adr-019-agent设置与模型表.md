# ADR-019 agent 设置：模型表缓存、新对话的默认值、各家图标

- 日期：2026-12-07
- 状态：已定（范围用户同意，见 product.md 第 93 条；技术做法 Claude 定）
- 相关：[adr-017](adr-017-对话与项目.md)（对话、ACP 的配置项）、[adr-014](adr-014-专属数据目录与缓存隔离.md)（专属目录）、[adr-018](adr-018-环境与依赖.md)（起进程用的环境）

## 背景

对话里的模型、思考等级、权限模式都是 ACP 的 `configOptions`，只有建了会话 agent 才给（adr-017）。不打开对话就不知道有哪些模型，每个新对话都从 agent 自己的默认值开始。用户要每个 agent 一页设置：看模型表、刷新、定新对话的默认值，并用各家自己的图标（product.md 第 93 条）。

2026-12-07 实测（codex-acp 2.13.0、agy 1.5.23）：

- `session/new` 回 `configOptions`：codex 有 model（26 个，来自主人 codex 配置里的服务商）、reasoning_effort、fast-mode、mode、collaboration_mode；agy 有 model（8 个）、thought_level、mode。两家另外还回老式的 `models`、`modes`，内容和 configOptions 重复，不用。
- **思考等级跟着模型变**：`session/set_config_option` 换了模型，回的 configOptions 里 category 为 `thought_level` 的那项换成这个模型能选的档（codex 有 6、5、3 档的；agy 有 4、3 档的，orchestrator 几个模型没有这一项）。
- `session/new` 不调用模型、不花额度；起进程到拿到列表一两秒，切 26 个模型也只要几秒。
- 握手回 `agentInfo.version`；codex 另推 `_auth/status_update`（登录方式），agy 在 `session/new` 的 `_meta.antigravity.tier` 给账号等级。

## 决定

### 1. 模型表：起一次 agent 问出来，存缓存

- 「拉模型表」= 起这家 agent，在一个空的临时目录（`os.tmpdir()/deskmate-catalog`）`session/new`，记下全部 configOptions；再把 model 的每个选项 `set_config_option` 一遍，记下每个模型的思考等级那一项（没有就记 `null`）；然后关进程。超时 60 秒。
- 存在 `cache/agent-catalogs-v1.json`（缓存，丢了能重拉），每家一份：拉的时间、agent 版本、configOptions、每个模型的思考等级。
- 什么时候重拉：设置页上点刷新；没有缓存时打开设置页；agent 版本变了（任何一次握手看到的版本和缓存里的不同）；Codex 页改了 codex 的配置（模型表、服务商都可能变）。同一家同时只拉一次。
- 平时对话里 agent 回的 configOptions 顺手并进缓存：会话级的选项照新的，当前模型的思考等级也记上。不另起进程。

### 2. 新对话的默认值

- 存在 `config/agent-defaults-v1.json`，每家一张「配置项 id → 值」。
- 设的时候按缓存检查：值得在那一项的选项里；思考等级按默认模型（没设就按缓存里 agent 自己的当前模型）能选的档检查。换了默认模型，旧的思考等级不在新模型的档里就去掉。
- 新建对话时把默认值放进对话的 `chosen`（主人在对话里选过的配置），模型排第一个、思考等级第二个。已有的「会话建好后把 chosen 一项项设上，不在选项里的跳过」（adr-017）原样生效，不另加一套。

### 3. 图标：运行时从主人装的 app 里读

- 各家 agent 的适配文件（`chat/agents/`）写明图标在哪个 app 的哪里：Codex 取 ChatGPT.app 的 `chatgptTemplate@2x.png`（codex 命令行本身不带图标），Antigravity 取 Antigravity.app 里 `app.asar` 内的 `trayTemplate@2x.png`（asar 的目录表是文件头里的一段 JSON，按偏移读出来，不引新依赖）。`/Applications` 和 `~/Applications` 都找。
- 都是 macOS 菜单栏用的单色模板图（只有透明度），界面拿它当遮罩、填 `currentColor`，跟着主题变色。
- 不放进仓库、不打进安装包：是别家的商标，只在主人自己装了那个 app 时显示。读不到就没有图标，界面用通用图标。读到的转成 `data:` 地址放进 agent 列表，进程里缓存一份；限 64 KB。

### 4. 接口

- `agents/listSettings`：每家的名字、装没装、版本、图标、缓存、默认值、是否正在拉、上次拉失败的原因。没有缓存的家（装了的）这时在后台开始拉。
- `agents/refreshCatalog {agent}`：后台重拉，马上回。
- `agents/updateDefault {agent, id, value | null}`：设或清一项默认值。
- 推送 `agents.changed`：缓存、默认值、拉取状态变了。

## 没做的

- 临时会话：见下面的补记。
- Claude：还没接这家 agent，图标的取法（Claude.app 的 `TrayIconTemplate@3x.png`）先记在这里。

## 补记（2026-12-07）：拉模型表的临时会话

- ACP 没有「不开会话就列模型」的方法：配置项只在 `session/new`（和 `session/resume`）的回复里给，所以临时会话省不掉。
- 用完按 agent 声明的能力收拾：声明了 `sessionCapabilities.delete` 就 `session/delete`，只声明 `close` 就 `session/close`，都没有就不动；收拾失败不影响拉到的模型表。
- 实测：codex-acp 2.13.0 声明了 delete，删完 `~/.codex/sessions` 里没有记录。agy 1.5.23 只声明了 close：关了之后 `~/.gemini/antigravity-cli/conversations/` 里还是留下一个空对话（0 步、约 400 KB），agy 的 `session/list` 不列它。
- 没用「续上上次的临时会话」来避免 agy 留记录：续上的会话停在上次切到的那个模型，就看不出 agy 自己的默认模型是哪个了。拉模型表只在第一次、手动刷新、agy 升级时跑，留下的不多；agy 以后支持 delete 会自动用上。

## 补记：上下文压缩线和窗口大小（2026-12-23，product.md 第 153 条）

压缩一直是 agent 自己做，Deskmate 只替主人定「用到多少 token 就压」。值放在对话和角色的 `chosen` 里，键是 `compact_at`（`contract/chat/compact.ts`），角色、派活、调用记录不用另开字段；没有就是 agent 自己的默认。

| | codex（codex-acp 2.14.1 / codex 0.177.4） | agy 1.5.30 |
| --- | --- | --- |
| 怎么设 | 起进程时在 `CODEX_CONFIG` 里带 `model_auto_compact_token_limit` | 环境变量 `AGY_CLI_AUTO_COMPACT_OVERRIDE` **只有终端版认**，`agy acp` 不理：设了 6 万，用到 21 万也没压 |
| Deskmate 的做法 | 改了之后，下一句话前重起进程、接上同一个会话 | 发下一句话前看用量，过线先发 `/compact` |
| 什么时候压 | 一轮当中也会压 | 只在两句话之间；一轮跑很长时，中途不会按这条线压，要等它自己的默认线（终端版 `/context` 显示 512k） |
| `/compact` | 管用，自己出一张卡 | 管用，但什么消息都不发，Deskmate 补一张卡 |

**窗口大小**用 agent 在对话里报的数（`usage_update` 的 `size`），不写死：

- codex 的模型不一样大：6.2 Sol、6.1 Terra、6.1 Sol 报 475000，另外六个报 258400（都是模型表里窗口的 95%）。agy 的 Gemini 都是 1048576，Claude 是 1000000。
- codex 切了模型，要说完一句才报新的；所以见过的按模型记在模型表缓存里（`windows`），切过去当下就按见过的显示。没见过的模型，角色里先给不挑窗口的几档。
- 给主人挑的档不超过窗口的 85%。

**注意**：主人自己发的话压缩后 codex 会留着一部分原文。把大段材料直接贴进话里、压缩线又定得很低（5 万）时，压完还在线上，会每句都压一次。界面上最低一档是 10 万，不容易碰到。

## 补记：压缩和别的事撞在一起时（2026-12-24）

codex、agy 各审了一遍上一篇补记的实现，复现出来的都改了（`chat/live.ts`、判断在 `chat/compaction.ts`，测试在 `modules/sessions/compact-turns.test.ts`）。定下来的做法：

- **主人自己点的和替主人压的只压一次。** agy 压完不报用量，存着的还是压之前的数，所以压过之后要等它报了新用量才再判断。app 重启后不记得压过，最多多压一次。
- **压完还在线上**：不每句都压，等用量比压完后第一次报的又长了线的四分之一再压；主人改了线就按新线重新判断。四分之一是按理由定的，没有实测过。
- **没压成**（agent 拒了、报错）：卡片标失败，主人那句照发。压缩线是省上下文用的，不能因为压不动就说不了话；agy 到自己的默认线还会压。以「取消」收场的，这一轮停下，主人那句不发。进程没了照旧算出错。
- **压缩途中来的插话**（agy 忙时的话会并进当前轮）：先放着，等主人那句发出去再送；主人自己点的压缩，压完就送。
- **`/compact` 单独发**：前面要附的话（撤回的附言、开场带入、没处放的系统提示词）留给下一句；带着附件的，压完再把附件单独发过去。
- **`CODEX_CONFIG` 以进程真正的环境为底**：登录 shell 里的，再盖上项目环境变量，在 `live-launch.ts` 里并好、起进程时盖上；关自带子 agent 的那一项同样处理。原来读的是 Deskmate 自己的环境，主人只写在 shell 里的会被冲掉。
- **起进程途中改了线**：起好之后再比一次，旧线的放掉重起。
- **没说过话的会话不去接**：真 codex-acp 实测，`session/new` 之后没发过话就重起，`session/resume` 回 `no rollout found`，会误报「之前的上下文不记得了」。这种直接开新会话。
