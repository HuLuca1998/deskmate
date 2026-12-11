// 自查用的插件后台（插件 2.0）：页面 call("ping") 回进程号；页面广播 "echo" 原样再广播 "echoed"
export function activate(ctx) {
  ctx.handle("ping", (params) => ({
    pong: params ?? null,
    pid: process.pid,
    id: ctx.id,
  }));
  ctx.handle("presence", () => presence);
  let presence = { open: 0, visible: 0 };
  ctx.onPresence((p) => {
    presence = p;
  });
  ctx.onMessage("echo", (data) => void ctx.broadcast("echoed", data));
}
