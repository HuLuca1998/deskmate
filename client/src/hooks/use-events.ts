import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { readEvent, type ServerEvent } from "../../../server/src/contract/api/events.ts";
import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { applyPush, type Folded } from "../../../server/src/contract/chat/fold.ts";
import { readGoal } from "../../../server/src/contract/chat/goal.ts";
import { readRolesView } from "../../../server/src/contract/chat/roles.ts";
import {
  readProjects,
  readSessionEventsPush,
  readSessionMeta,
  readSessions,
  type SessionMeta,
  upsertSession,
} from "../../../server/src/contract/chat/views.ts";
import { readCodex } from "../../../server/src/contract/codex.ts";
import { readDiscordState } from "../../../server/src/contract/discord.ts";
import { readDragState } from "../../../server/src/contract/drag.ts";
import { readEnvironment } from "../../../server/src/contract/environment.ts";
import { readIslandLayout } from "../../../server/src/contract/island.ts";
import { readMcpView } from "../../../server/src/contract/mcp.ts";
import { type OpenRequest, readOpenRequest } from "../../../server/src/contract/open.ts";
import { type PermissionId, readPermissionId, readPermissions } from "../../../server/src/contract/permissions.ts";
import { readPetLinkage, readPetPresentation } from "../../../server/src/contract/pet.ts";
import { readPins } from "../../../server/src/contract/pins.ts";
import { readPlace, readPlacements } from "../../../server/src/contract/placements.ts";
import { readSettings } from "../../../server/src/contract/settings.ts";
import { readStorageSummary } from "../../../server/src/contract/storage.ts";
import { readUpdateState } from "../../../server/src/contract/update-state.ts";
import { type PushPreview, readPushPreview } from "../../../server/src/contract/workspace-push.ts";
import { dragBus } from "../lib/drag-bus.ts";
import { editingSync } from "../lib/editing-sync.ts";
import { getEndpoint } from "../lib/http.ts";
import { qk } from "../lib/query-keys.ts";
import {
  applyGrantClosed,
  applyGrantRequested,
  applyGrantsChanged,
  readGrantClosed,
  readGrantRequest,
  readWorkspaceGrants,
  type WorkspaceGrantsState,
} from "../lib/workspace-grants.ts";
import { applyPluginEvent } from "../plugins/plugin-cache.ts";
import {
  createEventReplayGuard,
  ONE_SHOT,
  type PluginFailedPayload,
  readPluginFailed,
} from "../plugins/plugin-error.ts";
import { applyMediaEvent } from "../widgets/system/media-feed.ts";
import { useMediaFeed } from "./use-media.ts";

/** 所有任务树的缓存键前缀（lib/query-keys.ts 的 taskTree） */
const TREES = ["sessions", "tree"] as const;

/** 推送流连没连着：左下角主人菜单的连接状态 */
export type StreamStatus = "connecting" | "open" | "closed";

/** 叫界面做事的那几种事件（ui.*）交给外壳处理 */
export interface UiHandlers {
  openSettings(tab?: string): void;
  closeSettings(): void;
  resetDock(): void;
  /** 舞台页面才接：客户端开、关的形变（contract/stage.ts） */
  stage?(type: "stage.open" | "stage.close" | "stage.clear", payload: unknown): void;
  /** 客户端窗口才接：功能要用的系统权限没开，弹申请窗 */
  permissionNeeded?(id: PermissionId): void;
  /** 客户端窗口才接：点击宠物决策/通知气泡后打开对应插件面板 */
  openPluginPanel?(plugin: string, menu: string): void;
  /** 主进程转来的「打开」请求：agent 调插件的工具、插件自己请求（adr-022） */
  openTarget?(request: OpenRequest): void;
  /** 客户端窗口才接：插件连着崩停下时弹可点击提示（重连补发时不触发） */
  pluginFailed?(payload: PluginFailedPayload): void;
  /** 客户端窗口才接：⌘W（应用菜单）关当前面板，只剩最后一个时收起窗口（product.md 第 59 条 2026-12-07） */
  closePanel?(): void;
}

/** 重连的间隔：1、2、5 秒，之后一直 5 秒 */
const BACKOFF = [1_000, 2_000, 5_000];
/** 两次心跳之间最长等多久（server 15 秒一条）：超了就当断了，重连 */
const SILENCE_MS = 40_000;

/**
 * 收推送（docs/rules/15-api.md §6）：连上 /api/v1/events/socket（WebSocket），事件到了写缓存或交给外壳；
 * 断了按收到的最后一个序号续上（?since=），补不上（reset）就把缓存整个作废重取。不轮询。
 */
export function useEvents(handlers: UiHandlers): StreamStatus {
  const queryClient = useQueryClient();
  // 系统的「正在播放」组件在每个收推送的窗口里都可能画（首页、岛、组件库、固定的小窗口）
  useMediaFeed();
  const [status, setStatus] = useState<StreamStatus>("connecting");
  const ui = useRef(handlers);
  ui.current = handlers;
  /** 「环境」里每项用的是哪份：变了才重取 agent 列表 */
  const envUsing = useRef("");

  useEffect(() => {
    let stopped = false;
    let lastSeq = 0;
    let attempt = 0;
    const replay = createEventReplayGuard();

    const dispatch = (event: ServerEvent) => {
      const isLiveEvent = replay.onEvent(event);
      if (event.seq > 0) lastSeq = event.seq;
      const payload = event.payload as Record<string, unknown> | null;
      // 叫界面做一件事的指令只在当时有效：断线重连补发回来的（几分钟前的「关面板」「打开文件」）不再执行
      if (!isLiveEvent && ONE_SHOT.has(event.type)) return;
      switch (event.type) {
        case "settings.changed":
          queryClient.setQueryData(qk.settings, readSettings(event.payload));
          break;
        case "update.changed": {
          const state = readUpdateState(event.payload);
          if (state) queryClient.setQueryData(qk.update, state);
          break;
        }
        case "pins.changed":
          queryClient.setQueryData(qk.pins, readPins(event.payload));
          break;
        case "placements.changed": {
          const place = readPlace(payload?.place);
          const items = place ? readPlacements(payload?.items, place) : undefined;
          if (place && items) queryClient.setQueryData(qk.placements(place), items);
          break;
        }
        case "ui.editingChanged":
          editingSync.onEvent(payload?.editing === true, event.seq, (value) =>
            queryClient.setQueryData(qk.editing, value),
          );
          break;
        case "island.changed": {
          const layout = readIslandLayout(event.payload);
          if (layout) queryClient.setQueryData(qk.island, layout);
          break;
        }
        case "pet.changed": {
          const state = readPetPresentation(event.payload);
          if (state) queryClient.setQueryData(qk.pet, state);
          break;
        }
        case "pet.linkagesChanged": {
          const plugin = typeof payload?.plugin === "string" ? payload.plugin : undefined;
          const linkage = readPetLinkage(payload?.linkage);
          if (plugin && linkage) queryClient.setQueryData(qk.petLinkage(plugin), linkage);
          break;
        }
        case "ui.openPluginPanel": {
          if (typeof payload?.plugin === "string" && typeof payload?.menu === "string") {
            ui.current.openPluginPanel?.(payload.plugin, payload.menu);
          }
          break;
        }
        case "ui.openTarget": {
          const request = readOpenRequest(event.payload);
          if (request) ui.current.openTarget?.(request);
          break;
        }
        case "permissions.changed":
          queryClient.setQueryData(qk.permissions, readPermissions(event.payload));
          break;
        case "permissions.needed": {
          const id = readPermissionId(payload?.id);
          if (id) ui.current.permissionNeeded?.(id);
          break;
        }
        case "drag.changed": {
          const state = readDragState(event.payload);
          if (state) dragBus.emit(state);
          break;
        }
        case "plugins.changed":
        case "plugins.widgetView":
        case "plugins.settingsChanged":
        case "plugins.desktopChanged":
          applyPluginEvent(queryClient, event.type, event.payload);
          break;
        case "plugins.failed": {
          // 重连补发（?since=）的旧事件不补弹提示，只响应实时新事件
          const failed = readPluginFailed(event.payload);
          if (failed) ui.current.pluginFailed?.(failed);
          break;
        }
        case "media.changed":
          applyMediaEvent(queryClient, event.payload);
          break;
        case "discord.changed": {
          const state = readDiscordState(event.payload);
          if (state) queryClient.setQueryData(qk.discord, state);
          break;
        }
        case "mcp.changed": {
          const view = readMcpView(event.payload);
          if (view) queryClient.setQueryData(qk.mcp, view);
          break;
        }
        case "projects.changed":
          queryClient.setQueryData(qk.projects, readProjects(event.payload));
          break;
        case "sessions.changed":
          queryClient.setQueryData(qk.sessions, readSessions(event.payload));
          // 配置项、用量变了：环境信息跟着重取（只有开着浮层的那个会真去取）
          void queryClient.invalidateQueries({ queryKey: ["sessions", "env"] });
          void queryClient.invalidateQueries({ queryKey: TREES }, { cancelRefetch: false });
          break;
        case "roles.changed": {
          const view = readRolesView(event.payload);
          if (view) queryClient.setQueryData(qk.roles, view);
          break;
        }
        case "goals.changed": {
          // { session, goal }：goal 是 null 就是清掉了
          const session = typeof payload?.session === "string" ? payload.session : undefined;
          if (session) queryClient.setQueryData(qk.goal(session), readGoal(payload?.goal) ?? null);
          break;
        }
        case "sessions.meta": {
          // 一个对话的状态、用量、标题变了：只换清单里那一条（清单还没取到就不管，取的时候自然是新的）
          const meta = readSessionMeta(event.payload);
          if (!meta) break;
          queryClient.setQueryData<SessionMeta[]>(qk.sessions, (list) => (list ? upsertSession(list, meta) : list));
          void queryClient.invalidateQueries({ queryKey: qk.environment(meta.id) });
          // 任务树里每个节点的状态、这一路活的结果跟着变（只有开着任务面板的会真去取）
          void queryClient.invalidateQueries({ queryKey: TREES }, { cancelRefetch: false });
          break;
        }
        case "sessions.event": {
          const push = readSessionEventsPush(event.payload);
          if (!push) {
            // 这一批里有界面不认的：丢掉它之后条数就对不上了，直接整份重取那个对话
            if (typeof payload?.sessionId === "string")
              void queryClient.invalidateQueries({ queryKey: qk.session(payload.sessionId) }, { cancelRefetch: false });
            break;
          }
          // 有人报了计划：任务树重取
          if (push.events.some((e) => e.type === "plan"))
            void queryClient.invalidateQueries({ queryKey: TREES }, { cancelRefetch: false });
          const key = qk.session(push.sessionId);
          const prev = queryClient.getQueryData<Folded>(key);
          if (!prev) break;
          const next = applyPush(prev, push.from, push.events);
          // 中间缺了几条（断线、坏数据）：整个重取
          if (next) queryClient.setQueryData(key, next);
          // 流式时一秒十批：正在取的那一次别取消重来，不然流不停就永远取不完
          else void queryClient.invalidateQueries({ queryKey: key }, { cancelRefetch: false });
          break;
        }
        case "environment.changed": {
          const view = readEnvironment(event.payload);
          if (!view) break;
          queryClient.setQueryData(qk.envTools, view);
          // 装好、卸掉、换了用哪份：新对话的 agent 列表跟着重取（任务输出的推送很密，只在用哪份变了时取）
          const using = view.tools.map((t) => `${t.id}:${t.active ?? ""}`).join("|");
          if (using !== envUsing.current) {
            envUsing.current = using;
            void queryClient.invalidateQueries({ queryKey: qk.agents });
          }
          break;
        }
        case "agents.changed":
          // 模型表、默认值、拉取状态变了：设置页重取
          void queryClient.invalidateQueries({ queryKey: qk.agentSettings });
          break;
        case "codex.changed": {
          const view = readCodex(event.payload);
          if (view) queryClient.setQueryData(qk.codex, view);
          break;
        }
        case "storage.changed": {
          const summary = readStorageSummary(event.payload);
          if (summary) queryClient.setQueryData(qk.storage, summary);
          break;
        }
        case "workspace.grantRequested": {
          const req = readGrantRequest(event.payload);
          if (req) {
            queryClient.setQueryData<WorkspaceGrantsState>(qk.workspaceGrants, (prev) =>
              applyGrantRequested(prev, req),
            );
          }
          break;
        }
        case "workspace.grantClosed": {
          const requestId = readGrantClosed(event.payload);
          if (requestId) {
            queryClient.setQueryData<WorkspaceGrantsState>(qk.workspaceGrants, (prev) =>
              applyGrantClosed(prev, requestId),
            );
          }
          break;
        }
        case "workspace.pushRequested": {
          // 同一个插件对同一个项目只有一张：新的顶掉旧的
          const preview = readPushPreview(event.payload);
          if (preview) {
            queryClient.setQueryData<PushPreview[]>(qk.workspacePushes, (prev) => [
              ...(prev ?? []).filter(
                (p) =>
                  p.requestId !== preview.requestId &&
                  !(p.plugin === preview.plugin && p.project.id === preview.project.id),
              ),
              preview,
            ]);
          }
          break;
        }
        case "workspace.pushClosed": {
          const requestId = readGrantClosed(event.payload);
          if (requestId) {
            queryClient.setQueryData<PushPreview[]>(qk.workspacePushes, (prev) =>
              (prev ?? []).filter((p) => p.requestId !== requestId),
            );
          }
          break;
        }
        case "workspace.grantsChanged": {
          const grants = readWorkspaceGrants(event.payload);
          queryClient.setQueryData<WorkspaceGrantsState>(qk.workspaceGrants, (prev) =>
            applyGrantsChanged(prev, grants),
          );
          break;
        }
        case "stage.open":
        case "stage.close":
        case "stage.clear":
          ui.current.stage?.(event.type, event.payload);
          break;
        case "ui.openSettings":
          ui.current.openSettings(typeof payload?.tab === "string" ? payload.tab : undefined);
          break;
        case "ui.closeSettings":
          ui.current.closeSettings();
          break;
        case "ui.resetDock":
          ui.current.resetDock();
          break;
        case "ui.closePanel":
          ui.current.closePanel?.();
          break;
        case "reset":
          editingSync.onReset();
          void queryClient.invalidateQueries();
          break;
        case "ping":
          break;
      }
    };

    let socket: WebSocket | undefined;
    /** 连一次：开着就一直收，断了（或太久没消息）就 resolve，外面按间隔重连 */
    const once = (base: string, token: string) =>
      new Promise<void>((resolve) => {
        const since = lastSeq > 0 ? `?since=${lastSeq}` : "";
        replay.onConnect(lastSeq > 0);
        // WebSocket 不占 Chromium 对同一主机的 6 条 HTTP 连接（每个窗口挂一条 SSE 时，开到第 6 个窗口整个 app 卡住，
        // 2026-12-01 审查实测）。令牌放子协议里，不进地址（server/src/http/event-socket.ts）
        const ws = new WebSocket(`${base.replace(/^http/, "ws")}${ROUTES.eventsSocket.path}${since}`, [
          "deskmate",
          token,
        ]);
        socket = ws;
        let silence: ReturnType<typeof setTimeout> | undefined;
        const watch = () => {
          clearTimeout(silence);
          silence = setTimeout(() => ws.close(), SILENCE_MS);
        };
        ws.onopen = () => {
          setStatus("open");
          attempt = 0;
          watch();
          // 断线重连后从宿主重取一次工作区授权与推送确认框，确保漏掉或已关闭的状态一致
          if (lastSeq > 0) {
            void queryClient.invalidateQueries({ queryKey: qk.workspaceGrants });
            void queryClient.invalidateQueries({ queryKey: qk.workspacePushes });
          }
        };
        ws.onmessage = (message) => {
          watch();
          try {
            const event = readEvent(JSON.parse(String(message.data)));
            if (event) dispatch(event);
          } catch {
            // 坏的一条丢掉
          }
        };
        ws.onclose = () => {
          clearTimeout(silence);
          resolve();
        };
        ws.onerror = () => ws.close();
      });
    const connect = async () => {
      while (!stopped) {
        try {
          const { base, token } = await getEndpoint();
          await once(base, token);
        } catch {
          // app 还没起来：下面按间隔重连
        }
        if (stopped) return;
        setStatus("closed");
        await new Promise((r) => setTimeout(r, BACKOFF[Math.min(attempt++, BACKOFF.length - 1)]));
      }
    };
    void connect();
    return () => {
      stopped = true;
      socket?.close();
    };
  }, [queryClient]);

  return status;
}
