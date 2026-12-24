import { ERRORS } from "../../../server/src/contract/api/errors.ts";
import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { MAX_TIMEOUT_S } from "../../../server/src/contract/plugins/commands.ts";
import { ApiError, request } from "../lib/http.ts";
import { deliverChatAction } from "../panels/chat/chat-bus.ts";
import { deliverComposerRef } from "../panels/chat/composer-bus.ts";

/**
 * 插件 2.0 页面的转发（adr-030 补记「插件 2.0 的细节」）：插件页面在 sandbox 的 iframe 里，没有令牌，
 * 只能 postMessage 给父页面。这里是主项目为插件页面写的唯一一段：调用转给 pluginsRelay，
 * 推给这个插件的（plugins.event）转回 iframe。只认这个 iframe 自己发来的消息。
 */

type Listener = (event: Record<string, unknown>) => void;
const listeners = new Map<string, Set<Listener>>();

/** use-events.ts 收到 plugins.event 时调：按插件 id 分给开着的页面 */
export function emitPluginEvent(payload: unknown): void {
  if (!payload || typeof payload !== "object") return;
  const p = payload as Record<string, unknown>;
  if (typeof p.id !== "string") return;
  for (const fn of listeners.get(p.id) ?? []) fn(p);
}

export function onPluginEvent(id: string, fn: Listener): () => void {
  let set = listeners.get(id);
  if (!set) {
    set = new Set();
    listeners.set(id, set);
  }
  set.add(fn);
  return () => {
    set.delete(fn);
    if (!set.size) listeners.delete(id);
  };
}

/** 命令最长能跑多久（contract/plugins/commands.ts 的 MAX_TIMEOUT_S）再多等一点 */
const CALL_TIMEOUT_MS = (MAX_TIMEOUT_S + 10) * 1000;

/** 页面多久报一次露没露着（服务端 90 秒不报当关了） */
const PRESENCE_EVERY_MS = 30_000;

/**
 * 接上一个 iframe：转它的调用、把推送转进去、报它露没露着。
 * visible() 由 PluginFrame 给（页面在不在视口里、窗口露没露着）。返回拆掉的函数
 */
export function relayFrame(
  frame: HTMLIFrameElement,
  plugin: string,
  visible: () => boolean,
): { stop(): void; visibilityChanged(): void } {
  const key = crypto.randomUUID();
  const post = (m: unknown) => frame.contentWindow?.postMessage(m, "*");
  const onMessage = (e: MessageEvent) => {
    if (e.source !== frame.contentWindow) return;
    const r = e.data as Record<string, unknown> | null;
    if (r?.type !== "deskmate:call" || typeof r.seq !== "number" || typeof r.method !== "string") return;
    const seq = r.seq;
    const method = r.method;
    request(ROUTES.pluginsRelay, {
      body: { id: plugin, method, params: r.params ?? null, frame: key },
      // 调命令：超时由服务端按清单的 commands.<名字>.timeout 管（插件接口 3.0，最长 600 秒），这里不先截
      ...(method === "call" ? { timeoutMs: CALL_TIMEOUT_MS } : {}),
    })
      .then((data) => {
        // 往对话里加引用（adr-033 §8）：服务端认好了，插进这个窗口里那个对话的输入框；没开着就当找不到
        if (method === "chat.addRef" && !deliverComposerRef(data))
          throw new ApiError(ERRORS.chatSessionNotFound.code, ERRORS.chatSessionNotFound.key);
        // 在对话里滚到一处、往输入框里放一段话（adr-037 §7）：也只在这个窗口里做
        if ((method === "chat.reveal" || method === "chat.draft") && !deliverChatAction(method, data))
          throw new ApiError(ERRORS.chatSessionNotFound.code, ERRORS.chatSessionNotFound.key);
        return data;
      })
      .then(
        (data) => post({ type: "deskmate:result", seq, ok: true, data }),
        (err: unknown) =>
          post({
            type: "deskmate:result",
            seq,
            ok: false,
            error:
              err instanceof ApiError
                ? { code: err.code, msg: err.msg, params: err.params }
                : { code: -1, msg: String(err), params: {} },
          }),
      );
  };
  window.addEventListener("message", onMessage);
  const off = onPluginEvent(plugin, (event) => {
    // 页面自己发的 broadcast 不回给它自己；点名给别的页面的（文件变化，to）也不给
    if (event.type === "message" && event.from === key) return;
    if (event.type === "message" && typeof event.to === "string" && event.to !== key) return;
    const { id: _id, from: _from, to: _to, ...rest } = event;
    post({ type: "deskmate:event", event: rest });
  });
  let last: boolean | undefined;
  const report = (force = false) => {
    const now = visible();
    if (!force && now === last) return;
    last = now;
    void request(ROUTES.pluginsPresence, { body: { id: plugin, frame: key, visible: now } }).catch(() => {});
  };
  report(true);
  const timer = window.setInterval(() => report(true), PRESENCE_EVERY_MS);
  return {
    visibilityChanged: () => report(),
    stop() {
      window.clearInterval(timer);
      window.removeEventListener("message", onMessage);
      off();
      void request(ROUTES.pluginsPresence, { body: { id: plugin, frame: key, visible: null } }).catch(() => {});
    },
  };
}

/**
 * 固定样式组件的格子露没露着（插件接口 3.0，adr-034 §2.4）：格子挂上时开始报、拆掉时报关了。
 * 插件清单里「这个组件露着时才跑」的触发器按它开关；窗口藏起来（visibilityState）也算没露着。
 */
export function watchWidgetPresence(plugin: string, widget: string): () => void {
  const key = crypto.randomUUID();
  let last: boolean | undefined;
  const send = (visible: boolean | null) =>
    void request(ROUTES.pluginsPresence, { body: { id: plugin, frame: key, visible, widget } }).catch(() => {});
  const report = (force = false) => {
    const now = document.visibilityState === "visible";
    if (!force && now === last) return;
    last = now;
    send(now);
  };
  const onVisibility = () => report();
  report(true);
  document.addEventListener("visibilitychange", onVisibility);
  const timer = window.setInterval(() => report(true), PRESENCE_EVERY_MS);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
    send(null);
  };
}
