// 自查用的插件（插件接口 3.0，adr-034）：一组命令，有调用时宿主才起进程，闲了就退。
// 页面 call("ping") 回进程号；页面广播 "echo" 由页面自己转（命令没有常驻，听不了广播）
export const commands = {
  ping: (params, ctx) => ({
    pong: params ?? null,
    pid: process.pid,
    id: ctx.id,
  }),
  // 命令抛错：页面要拿到这句原因（插件接口 2.3）
  fail: (params) => {
    throw new Error(`名字不能空：${String(params)}`);
  },
  // 慢命令：超时时宿主先请它停（ctx.signal），它停了就回 aborted
  slow: (params, ctx) =>
    new Promise((resolve) => {
      const t = setTimeout(() => resolve("done"), Number(params) || 5000);
      ctx.signal.addEventListener("abort", () => {
        clearTimeout(t);
        resolve("aborted");
      });
    }),
  // 命令推给页面
  emit: (params, ctx) => {
    ctx.emit("echoed", params);
    return null;
  },
  // 正在播放：一次读
  media: (_params, ctx) =>
    ctx.media.now().then(
      (np) => ({ nowPlaying: np }),
      (err) => ({ error: String(err.message) }),
    ),
  // 项目资源（插件接口 2.3）：报两样假的，自查项目设置里的「资源」一节有东西可勾
  resources: (_params, ctx) =>
    ctx.resources.provide([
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
    ]),
  // 页面按对话报的状态，命令读
  view: (params, ctx) => ctx.session.get("view", params?.session),
  // 开场带入：来处在 ctx.origin，和工具命令一样
  context: (_params, ctx) => ({
    text: `session=${ctx.origin?.session ?? "none"}`,
  }),
  // agent 调的工具：回调用方是谁
  whoami: (params, ctx) => ({ args: params, origin: ctx.origin ?? null }),
  // 触发器跑的：记一笔，ping 能读回来
  tick: async (_params, ctx) => {
    const n = Number((await ctx.data.get()).ticks ?? 0) + 1;
    await ctx.data.save({ ticks: n });
    return n;
  },
  ticks: async (_params, ctx) => Number((await ctx.data.get()).ticks ?? 0),
  // 触发器：主人删了对话（插件接口 3.2）
  forget: (params, ctx) => ctx.data.write("forgot", params),
  // 先清自己的缓存再接着干 2.6 秒（比宿主让进程退的宽限长）：清缓存不能让正在跑的这条命令被杀
  clearThenWork: async (_params, ctx) => {
    await ctx.cache.clear();
    await new Promise((r) => setTimeout(r, 2600));
    return "rebuilt";
  },
  // 慢慢写：跑到一半宿主让进程退，也要写完再退
  slowSave: async (_params, ctx) => {
    await new Promise((r) => setTimeout(r, 300));
    await ctx.data.write("done", 1);
    return "saved";
  },
  // 宿主交的环境：和 ctx 的目录是同一处
  env: (_params, ctx) => ({
    dataDir: ctx.dataDir,
    envData: process.env.DESKMATE_PLUGIN_DATA_DIR,
    // 主人 shell 里才有的变量（测试里登记进子进程环境的）：插件进程该拿得到
    shellMark: process.env.DESKMATE_TEST_SHELL_MARK,
    cacheDir: ctx.cacheDir,
    envCache: process.env.DESKMATE_PLUGIN_CACHE_DIR,
    mode: process.env.DESKMATE_MODE,
  }),
};
