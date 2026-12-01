import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { parseSse, type ServerEvent } from "../../../server/src/contract/api/events.ts";
import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { readDragState } from "../../../server/src/contract/drag.ts";
import { readIslandLayout } from "../../../server/src/contract/island.ts";
import { type PermissionId, readPermissionId, readPermissions } from "../../../server/src/contract/permissions.ts";
import { readPins } from "../../../server/src/contract/pins.ts";
import { readPlace, readPlacements } from "../../../server/src/contract/placements.ts";
import { readSettings } from "../../../server/src/contract/settings.ts";
import { readUpdateState } from "../../../server/src/contract/update-state.ts";
import { dragBus } from "../lib/drag-bus.ts";
import { getEndpoint } from "../lib/http.ts";
import { qk } from "../lib/query-keys.ts";
import { applyPluginEvent } from "../plugins/plugin-cache.ts";
import { applyMediaEvent } from "../widgets/system/media-feed.ts";
import { useMediaFeed } from "./use-media.ts";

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
}

/** 重连的间隔：1、2、5 秒，之后一直 5 秒 */
const BACKOFF = [1_000, 2_000, 5_000];
/** 两次心跳之间最长等多久（server 15 秒一条）：超了就当断了，重连 */
const SILENCE_MS = 40_000;

/**
 * 收推送（docs/rules/15-api.md §6）：连上 /api/v1/events/stream，事件到了写缓存或交给外壳；
 * 断了按 Last-Event-ID 续上，补不上（reset）就把缓存整个作废重取。不轮询。
 */
export function useEvents(handlers: UiHandlers): StreamStatus {
  const queryClient = useQueryClient();
  // 系统的「正在播放」组件在每个收推送的窗口里都可能画（首页、岛、组件库、固定的小窗口）
  useMediaFeed();
  const [status, setStatus] = useState<StreamStatus>("connecting");
  const ui = useRef(handlers);
  ui.current = handlers;

  useEffect(() => {
    let stopped = false;
    let lastSeq = 0;
    let attempt = 0;
    let controller: AbortController | undefined;

    const dispatch = (event: ServerEvent) => {
      if (event.seq > 0) lastSeq = event.seq;
      const payload = event.payload as Record<string, unknown> | null;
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
          queryClient.setQueryData(qk.editing, payload?.editing === true);
          break;
        case "island.changed": {
          const layout = readIslandLayout(event.payload);
          if (layout) queryClient.setQueryData(qk.island, layout);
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
        case "media.changed":
          applyMediaEvent(queryClient, event.payload);
          break;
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
        case "reset":
          void queryClient.invalidateQueries();
          break;
        case "ping":
          break;
      }
    };

    const connect = async () => {
      while (!stopped) {
        controller = new AbortController();
        let silence: ReturnType<typeof setTimeout> | undefined;
        const watch = () => {
          clearTimeout(silence);
          silence = setTimeout(() => controller?.abort(), SILENCE_MS);
        };
        try {
          const { base, token } = await getEndpoint();
          const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
          if (lastSeq > 0) headers["Last-Event-ID"] = String(lastSeq);
          // EventSource 带不了令牌，用 fetch 读流（live-relay 也这么做）
          const response = await fetch(`${base}${ROUTES.eventsStream.path}`, { headers, signal: controller.signal });
          if (!response.ok || !response.body) throw new Error(`stream HTTP ${response.status}`);
          setStatus("open");
          attempt = 0;
          watch();
          const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
          let buffer = "";
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            watch();
            const parsed = parseSse(buffer + value);
            buffer = parsed.rest;
            for (const event of parsed.events) dispatch(event);
          }
        } catch {
          // 断了、超时了、app 还没起来：下面按间隔重连
        } finally {
          clearTimeout(silence);
        }
        if (stopped) return;
        setStatus("closed");
        await new Promise((r) => setTimeout(r, BACKOFF[Math.min(attempt++, BACKOFF.length - 1)]));
      }
    };
    void connect();
    return () => {
      stopped = true;
      controller?.abort();
    };
  }, [queryClient]);

  return status;
}
