import { ApiError, ERRORS } from "../contract/api/errors.ts";
import type { FileRef } from "../contract/chat/attachments.ts";
import type { ChatFacts } from "../contract/chat/facts.ts";
import { record } from "../contract/chat/shape.ts";
import { type MediaAction, readMediaAction } from "../contract/media.ts";
import { projectPath, readOpenTarget } from "../contract/open.ts";
import type { PluginManifest } from "../contract/plugins/manifest.ts";
import { PLUGIN_API_VERSION } from "../contract/plugins/version.ts";
import type { OpenService } from "../modules/open/service.ts";
import type { DesktopCards } from "../modules/plugins/desktop.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import { dataQuotaBytes, type PluginState } from "../modules/plugins/state.ts";
import { readWatchPaths } from "./path-watch.ts";
import type { SessionState } from "./session-state.ts";

/**
 * 插件的转接表（adr-030 补记「插件 2.0 的细节」、adr-034）：命令经 stdio、页面经父页面转来的 HTTP，
 * 调的是同一张表（"backend" 就是插件的命令那一头）。每个方法标明谁能调；参数一律当 unknown 逐项查，出错只抛 ApiError。
 */

export type Caller = "backend" | "page";

export interface BridgeDeps {
  service: PluginService;
  state: PluginState;
  desktop: DesktopCards;
  open?: OpenService;
  /** 正在播放（adr-011）：主项目自带组件、Discord、插件共用一份，只起一个 media-control 进程 */
  media?: () => MediaSource | undefined;
  /** 这个插件的页面要正在播放的推送（plugins.event 的 media）；页面关了就退订 */
  watchMedia?(id: string, frame?: string): void;
  /** 页面要听这几处文件的变化（插件接口 3.1）：回真听上的个数 */
  watchPaths?(id: string, frame: string, paths: string[]): number;
  /** 按对话分的页面状态（插件接口 3.0）：页面报、命令读 */
  session?: SessionState;
  /** 对话里认一个路径（adr-033 §8）：对话不在时抛错，路径不认得回 undefined */
  refOf?(session: string, path: string): FileRef | undefined;
  /** 对话里发生的事（插件接口 3.2，adr-037 §7）：对话不在时抛错 */
  chatFacts?(
    session: string,
    since: { epoch?: unknown; cursor?: unknown },
  ): ChatFacts;
  /** 视图页面要这个对话有新事时的推送；页面关了就停 */
  watchChat?(id: string, frame: string, session: string): void;
  /** 项目资源（插件接口 2.3，adr-032 §4）：插件报清单，项目设置里勾 */
  resources?: () =>
    | { provide(plugin: string, items: unknown): void }
    | undefined;
  /** 主人的项目：后台要读文件、跑 git 时知道在哪 */
  projects?: () => { id: string; name: string; path: string }[];
  /** 页面发的 broadcast 给后台，后台发的给页面；from 是谁发的 */
  broadcast(
    id: string,
    topic: string,
    data: unknown,
    from: Caller,
    frame?: string,
  ): void;
  /** 页面调后台：转成对插件进程的 RPC 请求 */
  callBackend(id: string, method: string, params: unknown): Promise<unknown>;
}

export interface MediaSource {
  state(): unknown;
  control(a: MediaAction): Promise<unknown>;
  subscribe(fn: (s: unknown) => void): () => void;
}

export interface BridgeCall {
  id: string;
  m: PluginManifest;
  deps: BridgeDeps;
  p: Record<string, unknown>;
  from: Caller;
  /** 页面调的：是哪个页面（broadcast 不回给它自己） */
  frame?: string;
}

interface Method {
  /** 谁能调；不写是两边都能 */
  only?: Caller;
  run(c: BridgeCall): unknown;
}

const text = (value: unknown, field: string, max = 256): string => {
  if (typeof value !== "string" || !value || value.length > max)
    throw new ApiError(ERRORS.invalid, { field });
  return value;
};

/** 按键读一份：只认它自己的键（key=constructor 不回原型上的东西） */
const own = (all: Record<string, unknown>, key: string): unknown =>
  Object.hasOwn(all, key) ? (all[key] ?? null) : null;

const quota = (c: BridgeCall) => dataQuotaBytes(c.m.permissions.dataQuota);

/** 加一个能力 = 加一行。名字和 1.x 的 ctx 成员对得上（ctx.data.read → data.read） */
const METHODS: Record<string, Method> = {
  "context.get": {
    run: ({ id, m, deps }) => ({
      id,
      apiVersion: PLUGIN_API_VERSION,
      settings: deps.state.settings(id, m.settings.fields),
    }),
  },
  "settings.get": {
    run: ({ id, m, deps }) => deps.state.settings(id, m.settings.fields),
  },
  "settings.set": {
    run: (c) =>
      (
        c.deps.service.updateSettings(c.id, {
          [text(c.p.key, "key", 64)]: c.p.value,
        }) as { values: unknown }
      ).values,
  },
  "data.get": { run: (c) => c.deps.state.data(c.id) },
  "data.read": {
    run: (c) => own(c.deps.state.data(c.id), text(c.p.key, "key")),
  },
  "data.save": {
    run: (c) => c.deps.state.saveData(c.id, c.p.data, quota(c)),
  },
  "data.write": {
    run: (c) =>
      c.deps.state.patchData(
        c.id,
        text(c.p.key, "key"),
        c.p.value ?? null,
        quota(c),
      ),
  },
  "cache.get": { run: (c) => c.deps.state.cache(c.id) },
  "cache.read": {
    run: (c) => own(c.deps.state.cache(c.id), text(c.p.key, "key")),
  },
  "cache.save": { run: (c) => c.deps.state.saveCache(c.id, c.p.cache) },
  "cache.write": {
    run: (c) =>
      c.deps.state.patchCache(c.id, text(c.p.key, "key"), c.p.value ?? null),
  },
  "cache.clear": { run: (c) => c.deps.state.clearCache(c.id) },
  "widgets.update": {
    only: "backend",
    run: (c) =>
      c.deps.service.setWidgetView(
        c.id,
        text(c.p.widget, "widget", 64),
        record(c.p.view) ?? null,
      ),
  },
  "desktop.open": {
    run: (c) =>
      c.deps.desktop.show(c.id, text(c.p.card, "card", 32), c.m, true),
  },
  "desktop.close": {
    run: (c) => c.deps.desktop.hide(c.id, text(c.p.card, "card", 32)),
  },
  // 密钥（插件接口 2.3，adr-032 §3.1）：只有后台能碰，页面要存密码经 ctx.call 交给后台
  "secrets.get": {
    only: "backend",
    run: (c) => c.deps.state.secrets.get(c.id, text(c.p.key, "key", 64)),
  },
  "secrets.set": {
    only: "backend",
    run: (c) =>
      c.deps.state.secrets.set(
        c.id,
        text(c.p.key, "key", 64),
        c.p.value ?? null,
      ),
  },
  "secrets.keys": {
    only: "backend",
    run: (c) => c.deps.state.secrets.keys(c.id),
  },
  "resources.provide": {
    only: "backend",
    run: (c) => {
      const r = c.deps.resources?.();
      if (!r) throw new ApiError(ERRORS.notFound);
      r.provide(c.id, c.p.items);
      return null;
    },
  },
  "projects.list": {
    only: "backend",
    run: (c) => c.deps.projects?.() ?? [],
  },
  "media.get": { run: (c) => media(c).state() },
  "media.control": {
    run: (c) => {
      const action = readMediaAction(c.p);
      if (!action) throw new ApiError(ERRORS.invalid, { field: "action" });
      return media(c).control(action);
    },
  },
  "media.watch": {
    only: "page",
    run: (c) => {
      media(c);
      c.deps.watchMedia?.(c.id, c.frame);
    },
  },
  // 页面按路径订文件变化（插件接口 3.1）：宿主替它听，变了只推给它（topic deskmate.fs）
  "fs.watch": {
    only: "page",
    run: (c) => {
      const paths = readWatchPaths(c.p.paths);
      if (!paths || !c.frame)
        throw new ApiError(ERRORS.invalid, { field: "paths" });
      return { watching: c.deps.watchPaths?.(c.id, c.frame, paths) ?? 0 };
    },
  },
  // 按对话分的页面状态（插件接口 3.0，adr-034 §2.6）：页面报「这个对话里我看着什么」，命令按对话读
  "session.set": {
    only: "page",
    run: (c) => {
      try {
        c.deps.session?.set(
          c.id,
          text(c.p.session, "session", 128),
          text(c.p.key, "key", 64),
          c.p.value ?? null,
          c.frame,
        );
      } catch (err) {
        if (err instanceof ApiError) throw err;
        throw new ApiError(ERRORS.invalid, { field: "value" });
      }
      return null;
    },
  },
  "session.get": {
    run: (c) =>
      c.deps.session?.get(
        c.id,
        text(c.p.session, "session", 128),
        text(c.p.key, "key", 64),
      ) ?? null,
  },
  open: { run: openTarget },
  "chat.addRef": { only: "page", run: addRef },
  // 对话里发生的事、有新事时的推送（插件接口 3.2，adr-037 §7）：只给会话插件的视图
  "chat.facts": {
    only: "page",
    run: (c) => {
      const session = viewSession(c);
      if (!c.deps.chatFacts) throw new ApiError(ERRORS.notFound);
      return c.deps.chatFacts(session, {
        epoch: c.p.epoch,
        cursor: c.p.cursor,
      });
    },
  },
  "chat.watch": {
    only: "page",
    run: (c) => {
      const session = viewSession(c);
      if (!c.frame) throw new ApiError(ERRORS.invalid, { field: "frame" });
      c.deps.watchChat?.(c.id, c.frame, session);
      return null;
    },
  },
  // 在对话里滚到一处、往输入框里放一段话：这里只查参数，动作由界面转接在主人点的那个窗口里做
  "chat.reveal": {
    only: "page",
    run: (c) => {
      const session = viewSession(c);
      const t = c.p.t;
      if (typeof t !== "number" || !Number.isFinite(t))
        throw new ApiError(ERRORS.invalid, { field: "t" });
      return {
        session,
        t,
        ...(c.p.id === undefined ? {} : { id: text(c.p.id, "id", 200) }),
      };
    },
  },
  "chat.draft": {
    only: "page",
    run: (c) => ({
      session: viewSession(c),
      text: text(c.p.text, "text", 4000),
    }),
  },
  broadcast: {
    run: (c) => {
      c.deps.broadcast(
        c.id,
        text(c.p.topic, "topic", 64),
        c.p.data ?? null,
        c.from,
        c.frame,
      );
      return null;
    },
  },
  call: {
    only: "page",
    run: (c) =>
      c.deps.callBackend(
        c.id,
        text(c.p.method, "method", 64),
        c.p.params ?? null,
      ),
  },
};

function media(c: BridgeCall) {
  const m = c.deps.media?.();
  if (!m) throw new ApiError(ERRORS.notFound);
  return m;
}

/** 请宿主把一个目标开给主人看（adr-022 §3）：agent 常给绝对路径，项目根里面的转成相对的 */
function openTarget(c: BridgeCall): unknown {
  const open = c.deps.open;
  if (!open) throw new ApiError(ERRORS.notFound);
  const raw = record(c.p.target);
  if (!raw) throw new ApiError(ERRORS.invalid, { field: "target" });
  const t: Record<string, unknown> = { ...raw };
  if (
    typeof t.project === "string" &&
    typeof t.path === "string" &&
    t.path.startsWith("/")
  )
    t.path = projectPath(t.path, open.project(t.project).path) ?? t.path;
  const target = readOpenTarget(t);
  if (!target) throw new ApiError(ERRORS.invalid, { field: "target" });
  const session =
    c.p.session === undefined ? undefined : text(c.p.session, "session", 128);
  open.open({
    target,
    source:
      c.from === "page" ? "user" : c.p.source === "follow" ? "follow" : "agent",
    ...(session ? { session } : {}),
  });
  return { target };
}

/**
 * 页面往对话的输入框里加一个 @ 引用（adr-033 §8）：这里只认对话和路径，回认好的引用；
 * 插进输入框由界面转接做，只落在发起的那个窗口
 */
function addRef(c: BridgeCall): unknown {
  const refOf = c.deps.refOf;
  if (!refOf) throw new ApiError(ERRORS.notFound);
  const session = text(c.p.session, "session", 128);
  const ref = refOf(session, text(c.p.path, "path", 4096));
  if (!ref) throw new ApiError(ERRORS.invalid, { field: "path" });
  return { session, ...ref };
}

/** 对话那几样只给会话插件（清单里有 views 的） */
function viewSession(c: BridgeCall): string {
  if (!c.m.views?.length) throw new ApiError(ERRORS.notFound);
  return text(c.p.session, "session", 128);
}

/** 调一个方法；插件得装着、开着。method 不在表里或这一边不许调都回 notFound */
export async function runBridge(
  deps: BridgeDeps,
  id: string,
  method: string,
  params: unknown,
  from: Caller,
  frame?: string,
): Promise<unknown> {
  const active = deps.service.active(id);
  if (!active) throw new ApiError(ERRORS.pluginNotFound, { id });
  const found = Object.hasOwn(METHODS, method) ? METHODS[method] : undefined;
  if (!found || (found.only && found.only !== from))
    throw new ApiError(ERRORS.notFound);
  const out = await found.run({
    id,
    m: active.manifest,
    deps,
    p: record(params) ?? {},
    from,
    ...(frame ? { frame } : {}),
  });
  return out ?? null;
}
