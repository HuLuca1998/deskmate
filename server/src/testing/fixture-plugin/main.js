// 自查用的插件后台（插件 2.0）：页面 call("ping") 回进程号；页面广播 "echo" 原样再广播 "echoed"；正在播放的推送
export function activate(ctx) {
  ctx.handle("ping", (params) => ({
    pong: params ?? null,
    pid: process.pid,
    id: ctx.id,
  }));
  ctx.handle("presence", () => presence);
  // 处理函数抛错：页面要拿到这句原因（插件接口 2.3）
  ctx.handle("fail", (params) => {
    throw new Error(`名字不能空：${String(params)}`);
  });
  let presence = { open: 0, visible: 0 };
  ctx.onPresence((p) => {
    presence = p;
  });
  ctx.onMessage("echo", (data) => void ctx.broadcast("echoed", data));
  // 正在播放：页面 call("watchMedia") 后台才开始收推送，收到的最后一份由 call("lastMedia") 拿
  let lastMedia = null;
  ctx.handle("watchMedia", () => {
    ctx.media.onChange((np, available) => {
      lastMedia = { nowPlaying: np, available };
    });
    return ctx.media.now().then(
      (np) => ({ nowPlaying: np }),
      (err) => ({ error: String(err.message) }),
    );
  });
  ctx.handle("lastMedia", () => lastMedia);
  // 项目资源（插件接口 2.3）：报两样假的，自查项目设置里的「资源」一节有东西可勾
  void ctx.resources?.provide([
    {
      id: "srv-1",
      kind: "server",
      name: "staging-web",
      note: "deploy@10.0.0.5 · 只读",
    },
    {
      id: "db-1",
      kind: "mysql",
      name: "orders-db",
      note: "10.0.0.7:3306/orders · 只读",
    },
  ]);
  // 宿主交的环境：和 ctx 的目录是同一处
  ctx.handle("env", () => ({
    dataDir: ctx.dataDir,
    envData: process.env.DESKMATE_PLUGIN_DATA_DIR,
    cacheDir: ctx.cacheDir,
    envCache: process.env.DESKMATE_PLUGIN_CACHE_DIR,
    mode: process.env.DESKMATE_MODE,
  }));
}
