import { randomBytes } from "node:crypto";
import { ApiError, ERRORS } from "../contract/api/errors.ts";
import type { PluginManifest } from "../contract/plugins/manifest.ts";
import { sseStream } from "../http/sse-queue.ts";
import type { PluginApiDeps } from "./plugin-api.ts";

interface Flow {
  resources: Map<string, () => void>;
  modern: boolean;
  role: string;
  visible: boolean;
  topics: Set<string>;
  replace(topics: string[]): void;
  send(type: string, data: unknown): void;
  close(): void;
}
const streams = new Map<string, Map<string, Flow>>();
const presence = new Map<string, { open: number; visible: number }>();

/** 宿主按新页面流统计在场。 */
export function getPresence(id: string): { open: number; visible: number } {
  const pages = [...(streams.get(id)?.values() ?? [])].filter(
    (f) => f.modern && f.role === "page",
  );
  return { open: pages.length, visible: pages.filter((f) => f.visible).length };
}
function changed(id: string): void {
  const next = getPresence(id);
  const prev = presence.get(id) ?? { open: 0, visible: 0 };
  if (prev.open === next.open && prev.visible === next.visible) return;
  presence.set(id, next);
  for (const f of streams.get(id)?.values() ?? []) {
    if (f.topics.has("presence")) f.send("presence.changed", next);
  }
}
function flowOf(id: string, stream: unknown): Flow {
  const flow =
    typeof stream === "string" ? streams.get(id)?.get(stream) : undefined;
  if (!flow?.modern) throw new ApiError(ERRORS.invalid, { field: "stream" });
  return flow;
}
/** 替换整组主题；权限不足的主题由每条流忽略。 */
export function subscribeStream(
  id: string,
  stream: unknown,
  topics: unknown,
): void {
  const f = flowOf(id, stream);
  if (!Array.isArray(topics) || !topics.every((t) => typeof t === "string"))
    throw new ApiError(ERRORS.invalid, { field: "topics" });
  f.replace(topics);
}
/** 后台不能报告页面可见性。 */
export function setPresence(
  id: string,
  stream: unknown,
  visible: unknown,
): void {
  const f = flowOf(id, stream);
  if (f.role !== "page") return;
  if (typeof visible !== "boolean")
    throw new ApiError(ERRORS.invalid, { field: "visible" });
  f.visible = visible;
  changed(id);
}
/** 只向本插件的新订阅者广播，跳过发送者。 */
export function broadcast(
  id: string,
  sender: unknown,
  topic: unknown,
  data: unknown,
): void {
  if (typeof topic !== "string" || !/^[A-Za-z0-9._:-]{1,64}$/.test(topic))
    throw new ApiError(ERRORS.invalid, { field: "topic" });
  if (Buffer.byteLength(JSON.stringify(data ?? null)) > 64 * 1024)
    throw new ApiError(ERRORS.tooLarge);
  for (const [key, f] of streams.get(id) ?? []) {
    if (key !== sender && f.topics.has("message"))
      f.send("message", { topic, data: data ?? null });
  }
}
/** 停用后取消流和底层监听。 */
export function closePluginStreams(id: string): void {
  for (const f of [...(streams.get(id)?.values() ?? [])]) f.close();
  streams.delete(id);
  presence.delete(id);
}
/** 新流按主题懒订阅；无 topics 参数的旧流保留按权限全推。 */
export function eventStream(
  id: string,
  m: PluginManifest,
  deps: PluginApiDeps,
  req: Request,
): Response {
  const params = new URL(req.url).searchParams;
  const modern = params.has("topics");
  const role = params.get("role") === "main" ? "main" : "page";
  const key = randomBytes(9).toString("base64url");
  let stop = (): void => {};
  const sse = sseStream({ onCancel: () => stop() });
  const send = (type: string, data: unknown) => sse.send(type, data);
  const cancels = new Map<string, () => void>();
  const allowed = new Set([
    "message",
    "data",
    "cache",
    ...(role === "main" ? ["presence"] : []),
    ...(m.permissions.media ? ["media"] : []),
    ...(m.permissions.systemMonitor ? ["system"] : []),
    // 工具、回执、开场带入都走 tools 主题（adr-027 §9）
    ...((m.permissions.tools || m.permissions.context) && role === "main"
      ? ["tools"]
      : []),
  ]);
  let set = streams.get(id);
  if (!set) {
    set = new Map();
    streams.set(id, set);
  }
  const f: Flow = {
    resources: new Map(),
    modern,
    role,
    visible: true,
    topics: new Set(),
    send,
    replace(topics) {
      const next = new Set(topics.filter((t) => allowed.has(t)));
      const hadPresence = f.topics.has("presence");
      for (const [t, cancel] of cancels)
        if (!next.has(t)) {
          cancel();
          cancels.delete(t);
        }
      f.topics = next;
      if (next.has("media") && !cancels.has("media") && deps.media)
        cancels.set(
          "media",
          deps.media.subscribe((s) =>
            send("media.changed", { type: "media.changed", ...s }),
          ),
        );
      if (next.has("system") && !cancels.has("system") && deps.systemMonitor)
        cancels.set(
          "system",
          deps.systemMonitor.subscribe((snapshot) =>
            send("system.changed", { type: "system.changed", snapshot }),
          ),
        );
      if (next.has("tools") && !cancels.has("tools") && deps.tools)
        cancels.set(
          "tools",
          deps.tools.subscribe(id, (e) => send(e.type, e)),
        );
      if (!hadPresence && next.has("presence"))
        send("presence.changed", getPresence(id));
    },
    close() {
      stop();
      sse.close();
    },
  };
  set.set(key, f);
  sse.ping();
  if (modern) send("hello", { stream: key });
  const timer = setInterval(() => sse.ping(), 15_000);
  const unsubscribe = deps.state.subscribe(id, (e) => {
    if (
      e.type === "settings.changed" ||
      e.type === "cache.cleared" ||
      (modern &&
        ((e.type === "data.changed" && f.topics.has("data")) ||
          (e.type === "cache.changed" && f.topics.has("cache"))))
    )
      send(e.type, e);
  });
  let stopped = false;
  stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    unsubscribe();
    for (const cancel of cancels.values()) cancel();
    cancels.clear();
    for (const cancel of f.resources.values()) cancel();
    f.resources.clear();
    set.delete(key);
    // 停用时整张表已被 closePluginStreams 拿掉、可能又建了新的：只删自己那张
    if (!set.size && streams.get(id) === set) streams.delete(id);
    req.signal.removeEventListener("abort", f.close);
    changed(id);
    if (!set.size) presence.delete(id);
  };
  f.replace(
    modern
      ? (params.get("topics") ?? "").split(",")
      : ["media", "system", "tools"],
  );
  changed(id);
  req.signal.addEventListener("abort", f.close, { once: true });
  if (req.signal.aborted) f.close();
  return sse.response();
}
/** 在新流上挂具名资源，流关闭时统一释放；不认识资源所属业务。 */
export function streamResources(id: string, stream: unknown) {
  const f = flowOf(id, stream);
  return {
    has: (key: string) => f.resources.has(key),
    add: (key: string, cancel: () => void) => {
      f.resources.get(key)?.();
      f.resources.set(key, cancel);
    },
    remove: (key: string) => {
      f.resources.get(key)?.();
      f.resources.delete(key);
    },
    send: (type: string, data: unknown) => f.send(type, data),
  };
}
