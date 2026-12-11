# 15 · 接口：请求、回复、错误码、推送、命令行

界面、命令行（以后还有局域网里别人的设备）和 server 之间只有一套接口：**本机 HTTP + 一条推送流**。
为什么这么定见 [adr-008](../adr-008-本机通信.md)。做法参照 live-relay，推送和本机鉴权是自己加的。

---

## 1. 通道 ★

| 什么 | 怎么走 |
| --- | --- |
| 请求、回复 | server 起的 HTTP 服务：只听 `127.0.0.1`，端口在固定的一段里挑第一个空的（正式版 47800–47809，开发态 47900–47949，`store/runtime-mode.ts`），整段被占才随机 |
| 推送（server → 窗口） | 同一个服务上的 WebSocket：`GET /api/v1/events/socket`，令牌放在子协议里（`["deskmate", <令牌>]`） |
| 推送（server → 命令行、curl） | 同一个服务上的 SSE：`GET /api/v1/events/stream`，事件格式和 WebSocket 那条一样 |
| 界面怎么找到它 | preload 交出地址和令牌（`window.deskmate.getEndpoint()`）。这是 Electron 跨进程消息**唯一**剩下的用处 |
| 命令行怎么找到它 | 专属数据目录（`~/.deskmate/`，adr-014）里的 `runtime.json`（端口、令牌、进程号），只有本人可读（0600），app 退出时删掉 |
| 外来插件怎么调 | 插件后台是看护器起的 Node 进程，经 stdio JSON-RPC 调转接表（`plugins/bridge.ts`）；页面在 sandbox iframe 里，经父页面转成 `pluginsRelay`（带界面的令牌）。页面文件 `/plugins/<id>/…` 和 `/__deskmate/sdk.js` 不要令牌、回 `Access-Control-Allow-Origin: *`（[adr-030](../adr-030-web为主与插件出沙箱.md) 补记） |

- **每个请求都带令牌**：`Authorization: Bearer <令牌>`。令牌每次启动随机生成，不存盘（`runtime.json` 除外）。
- **只认本机**：`Host` 必须是 `127.0.0.1:<端口>` 或 `localhost:<端口>`，挡住网页借浏览器打本机端口（DNS rebinding）；不回 CORS 头。
- 不新加 Electron 跨进程消息。要让主进程做事、要主进程告诉界面什么，都走接口和推送。

---

## 2. 路径和方法 ★

路径一律 `/api/v1/<模块>/<动词><实体>`，模块和动作都是小写开头的驼峰（`camelCase`）：

| 动词开头 | 方法 | 例子 |
| --- | --- | --- |
| `get` | GET | `GET /api/v1/settings/getSettings` |
| `list` | GET | `GET /api/v1/widgets/listWidgets` |
| `update`、`save` | PUT | `PUT /api/v1/settings/updateSettings` |
| `delete` | DELETE | `DELETE /api/v1/xxx/deleteXxx` |
| 别的（`check`、`apply`、`open`、`report`……） | POST | `POST /api/v1/update/checkUpdate` |

- **GET 不改任何东西**。改东西的都不是 GET。
- 路由表只有一处：`server/src/contract/api/routes.ts`（server、界面、命令行共用）。名字和方法对不上，测试拦。
- 版本号 `v1` 只在接口形状不兼容地变了时才升，旧的同时保留到界面和命令行都换过去。

---

## 3. 请求

- 请求体是 JSON，**上限 1 MB**；GET 不带请求体，参数放查询串，只放简单的值。
- 字段名小写开头的驼峰。
- **收的一端逐项检查**（硬规矩 4）：每个接口的输入在 `contract/` 里有一个 `read*` / `patch*` 函数，类型、范围、认不认识都查，坏的丢掉或回 `40001`。

---

## 4. 回复信封 ★

不管成功失败，回复都是这一个形状（`contract/api/envelope.ts`）：

```json
{ "code": 0, "msg": "ok", "params": {}, "data": { "…": "…" }, "traceId": "k3f9x2" }
```

| 字段 | 是什么 |
| --- | --- |
| `code` | `0` 成功；别的见错误码表 |
| `msg` | **词条的键**（`ok`、`err.validation.invalid`……）。server 不翻译：界面按键翻（docs/rules/14-i18n.md），命令行打错误码表里的英文说明 |
| `params` | 插值参数，比如出错的字段 `{ "field": "appearance.mode" }` |
| `data` | 成功时的数据；失败时没有 |
| `traceId` | 每个请求一个，server 的日志里同一个；用户报问题时贴它 |

HTTP 状态和 `code` 一致（`code` 的前三位就是状态码），成功是 200。

---

## 5. 错误码 ★

**只有一张表**：`server/src/contract/api/errors.ts`。加错误码只能在这里加，每条有：码、键、英文说明。

| 码段 | 谁的错 | 例 |
| --- | --- | --- |
| `0` | 成功 | — |
| `400xx` | 请求本身不对 | `40000` 不是合法 JSON；`40001` 字段不对（`params.field`） |
| `401xx` | 没带令牌或令牌不对 | `40100` |
| `403xx` | 不许这么调 | `40300` Host 或来源不是本机 |
| `404xx` | 没有这个接口、要的东西不存在 | `40400` |
| `405xx` / `409xx` / `413xx` / `429xx` | 方法不对 / 现在的状态不让做 / 请求太大 / 太多了 | |
| `500xx` | server 自己出错 | `50000` |
| `503xx` | 依赖的东西现在用不了 | |

- 码的前三位 = HTTP 状态；后两位在同一状态下编号。**码不复用、不改义**，作废的留着不删。
- 键的写法 `err.<模块>.<名字>`，中英两份词条里都要有（多语言检查查）。
- 业务层只抛 `ApiError`（带码和参数），不往信息里塞句子；接口层统一包成信封。未知的异常一律回 `50000`，细节只进日志。

---

## 6. 推送 ★

- `GET /api/v1/events/stream`，SSE。每条事件：

  ```
  id: 42
  event: settings.changed
  data: {"seq":42,"type":"settings.changed","at":"2026-12-01T08:00:00.000Z","payload":{…}}
  ```

- **窗口一律走 WebSocket，不走 SSE**：Chromium 对同一主机最多 6 条 HTTP 连接，每个窗口挂一条 SSE 时开到第 6 个窗口，
  普通请求排不上队、整个 app 卡死（2026-12-01 审查实测 4～15 秒超时）。WebSocket 不占那 6 条。
  WebSocket 的鉴权和 HTTP 一样：Host 只认本机；带 Origin 的只认 app 自己的页面（`file://`）；令牌在子协议里，不进地址和日志。
  每条消息是一个事件的 JSON（`{seq,type,at,payload}`）；续传用查询串 `since`。
- 类型写成 `<模块>.<发生了什么>`：`settings.changed`、`update.changed`、`ui.openSettings`……类型表只有一处：`contract/api/events.ts`，每种都有收的一端的检查。
- 连上先发一条 `ping`，之后每 15 秒一条，命令行和界面都靠它判断连接是否还活着。
- **断线续传**：重连时带 `Last-Event-ID`（或查询串 `since`），server 补发之后的事件；只留最近 200 条，落后太多就先发一条 `reset`，界面收到后把所有缓存作废重取。
- 推送只说「什么变了」，带上新的值（能直接写进缓存的就带）；界面按缓存键失效或写入，**不靠轮询**。

---

## 7. server 分层 ★

每个模块一个目录 `server/src/modules/<模块>/`，两个文件（2026-12-08 起；原来还有一个只做转发的 `router.ts`，删了）：

| 文件 | 管什么 | 不许 |
| --- | --- | --- |
| `api.ts` | 收：检查输入；发：把 service 的结果交出去。导出一个 `xxxApi(service)`，回一张「**路由名** → 处理函数」的表，键就是路由表（`contract/api/routes.ts`）里的名字 | 写业务逻辑 |
| `service.ts` | 业务：读写设置、查更新…… | 认识 HTTP（不碰请求、回复、状态码） |

- 装配点只有一处：`server/src/http/mount.ts`，把各模块的表合起来整个挂上。没登记就不生效，不做目录扫描；合起来必须正好盖住路由表——少一条路由**编译不过**（`satisfies Record<路由名, Handler>`），多出一个不是路由名的键启动时报错。
- 命令行以后要离线做的事（不用 app 开着），直接调 service，不走 HTTP。

---

## 8. 界面怎么调 ★

| 什么 | 唯一出处 |
| --- | --- |
| 发请求 | `client/src/lib/http.ts`：带令牌、超时、拆信封，出错统一成 `ApiError(code, msg, params, traceId)` |
| 每个模块的接口 | `client/src/api/<模块>.ts`，一个模块一份，对着路由表写 |
| 缓存的键 | `client/src/lib/query-keys.ts`；作废一律按前缀 |
| 写操作 | `useAction`（`client/src/hooks/use-action.ts`）：统一处理进行中、成功和失败提示 |
| 推送 | `useEvents`（`client/src/hooks/use-events.ts`）：收事件、写缓存或作废 |

- 数据一律经 react-query 取，组件里不直接 `fetch`、不自己写 try/catch 加提示。
- 改设置这类手感要紧的，先按本地算的画（乐观更新），回复到了以回复为准（硬规矩 4）。

---

## 9. 命令行

`deskmate <资源> <动作> [参数]`，调的是同一套接口：

```bash
deskmate status                       # 连上了没有、哪一版、谁的电脑
deskmate settings get
deskmate settings set appearance.mode=dark
deskmate update check
deskmate events                       # 跟着推送流打印
deskmate routes                       # 列出全部接口
```

- `--json`：原样输出信封，给脚本和 AI 用；不加就打给人看的。
- 退出码：`0` 成功；`1` 接口回了错误（打出码、英文说明、traceId）；`2` 连不上 app（没开着、`runtime.json` 不在）。
- 命令行只是调用方之一，不放业务逻辑。

---

## 10. 加一个接口

1. `contract/api/routes.ts` 加一行（名字、方法、路径）；输入要检查的，在 `contract/` 里写 `read*` 并加测试。
2. `modules/<模块>/service.ts` 写业务，`api.ts` 收发（键用路由名）；新模块在 `http/mount.ts` 登记。
3. 有新的错误就在 `errors.ts` 加码，中英词条加键。
4. 界面：`api/<模块>.ts` 加调用，`query-keys.ts` 加键；会变的数据想好推什么事件。
5. 命令行需要的话加一条子命令。
6. 测试：新接口在 `server/src/http/*.test.ts` 里起服务真调一次，含一个出错的情况。
