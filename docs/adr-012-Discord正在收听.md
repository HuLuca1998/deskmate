# ADR-012 Discord「正在收听」同步：直连本机 Discord IPC

- 日期：2026-12-02
- 状态：已定（技术决策，AI 拍板）
- 关联：[product.md](product.md) 已定第 71 条；[adr-011](adr-011-读正在播放.md) 提供本机「正在播放」数据源

## 决定

1. **零新依赖，纯 Node `net` 模块实现 Discord IPC v1 客户端**（`server/src/modules/discord/ipc.ts`）：
   - 按顺序扫描 `os.tmpdir()`、`process.env.TMPDIR`、`/tmp`、`XDG_RUNTIME_DIR` 下的 `discord-ipc-0`～`discord-ipc-9` Unix 域套接字。
   - 按 Discord RPC 二进制帧协议（8 字节小端头 `[op: u32, len: u32]` + UTF-8 JSON 正文）发送 `op = 0` 握手并解析 `READY` 事件里的当前 Discord 用户（头像、昵称、用户名），发送 `op = 1` 的 `SET_ACTIVITY`（`type: 2` 正在收听）更新或清空动态。
   - 开启但本机没开 Discord 时，每 8 秒静默重连；不阻塞主进程、不弹报错。
2. **默认内置公开 Application ID，开箱即用，同时支持用户自定义覆盖**：
   - Discord Application ID 是公开标识符（非密钥），不涉及 OAuth 或 Bot Token，只对本机已登录的 Discord 客户端发 `SET_ACTIVITY`。
   - 依据「点击开启直接生效」的要求，内置默认公开 Application ID 并在设置「隐私 / 高级」里提供可选的自定义 Application ID 输入框（留空用默认）。
3. **公共封面图 URL 经 iTunes Search API 查询并按 `trackKey` 缓存**：
   - Discord `assets.large_image` 只接受 `https://` 图片地址，不接受 `data:image/...` 的 base64 封面。
   - 换歌且启用了封面时，后台经公开免密钥的 `https://itunes.apple.com/search` 取高清专辑图 URL（超时 5 秒，失败静默退回无图），结果在进程内按 `trackKey` 缓存。设置里的实时预览卡优先使用本机 `NowPlaying.artwork`（零延迟），同时保留与 Discord 相同的排版。
4. **设置与状态落盘及界面入口**：
   - 独立存盘文件 `discord-v1.json`，走标准三层（`router.ts` / `api.ts` / `service.ts`），接口 `GET /api/v1/discord/getState`、`PUT /api/v1/discord/updateSettings`，变化推送 `discord.changed`。
   - **入口归属音乐类插件子菜单**（2026-12-02 用户明确决定，product.md 第 71 条）：Deskmate 代码不出现具体插件名（守硬规矩 2）；凡声明 `permissions.media: true` 的插件，其设置子菜单自动挂载 Discord「正在收听」面板，主设置侧栏不再单列 Discord 顶层入口。

## 放弃的方案

| 方案 | 为什么不用 |
| --- | --- |
| 引入 `discord-rpc` / `@xhayper/discord-rpc` npm 包 | 违反硬规矩 8（不主动引入新依赖），且核心协议仅约 120 行纯 Node 代码 |
| 做成沙箱外来插件 | 沙箱插件没有 Node 也没有 Unix 域套接字权限（adr-009），连不上 `discord-ipc-0` |
| 用 Discord Bot Token 更新状态 | Bot 只能改 Bot 自己的状态，不能改主人个人账号的「正在收听」 |
