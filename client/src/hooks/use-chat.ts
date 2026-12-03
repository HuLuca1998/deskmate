import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { AskAnswer } from "../../../server/src/contract/chat/events.ts";
import { EMPTY_FOLD, type Folded, foldChat } from "../../../server/src/contract/chat/fold.ts";
import type { AgentId, Project, SessionMeta } from "../../../server/src/contract/chat/views.ts";
import * as api from "../api/chat.ts";
import { useT } from "../i18n/use-t.ts";
import { qk } from "../lib/query-keys.ts";
import { duration } from "../panels/chat/chat-panels.ts";
import { useAction } from "./use-action.ts";

/**
 * 对话与项目（docs/adr-017-对话与项目.md）。清单类的经推送整张写进缓存（projects.changed、sessions.changed、
 * owner.changed）；一个对话的内容是叠好的 Folded，推送 sessions.event 接着叠（hooks/use-events.ts → contract 的 applyPush）。
 */

const forever = Number.POSITIVE_INFINITY;

export const useProjects = (): Project[] | undefined =>
  useQuery({ queryKey: qk.projects, queryFn: api.listProjects, staleTime: forever }).data;

/** 认识的 agent 和装没装（装好新的过一分钟能看到） */
export const useAgents = () => useQuery({ queryKey: qk.agents, queryFn: api.listAgents, staleTime: 60_000 }).data;

/** 全部对话，最近动过的在前 */
export const useSessions = (): SessionMeta[] | undefined =>
  useQuery({ queryKey: qk.sessions, queryFn: api.listSessions, staleTime: forever }).data;

/** 一个对话：元数据（对话清单里那条，推送实时更新）和叠好的内容 */
export function useChat(id: string): { meta: SessionMeta | undefined; folded: Folded | undefined } {
  const sessions = useSessions();
  const meta = useMemo(() => sessions?.find((s) => s.id === id), [sessions, id]);
  const { data: folded } = useQuery({
    queryKey: qk.session(id),
    queryFn: async () => foldChat((await api.getSession(id)).events, EMPTY_FOLD),
    staleTime: forever,
  });
  return { meta, folded };
}

/** 环境信息：只在浮层打开时取；对话的配置、用量变了会作废重取 */
export const useEnvironment = (id: string, enabled: boolean) =>
  useQuery({ queryKey: qk.environment(id), queryFn: () => api.getEnvironment(id), enabled, staleTime: 30_000 }).data;

/** 所有没答的主人请求（侧栏给有卡片在等的对话打标记） */
export const useOwnerRequests = () =>
  useQuery({ queryKey: qk.ownerRequests, queryFn: api.listOwnerRequests, staleTime: forever }).data;

/**
 * 写操作：失败由 useAction 提示。清单类的结果直接写进缓存；一轮的进展靠推送，不在这里等。
 * addProject 不给路径就弹系统的选文件夹框，主人取消了回 null。
 */
export function useChatActions() {
  const qc = useQueryClient();
  const set = useCallback(
    <T>(key: readonly unknown[], fn: () => Promise<T>) =>
      async () => {
        const v = await fn();
        qc.setQueryData(key, v);
        return v;
      },
    [qc],
  );
  return {
    addProject: useAction(
      useCallback(
        async (path?: string) => {
          const r = await api.addProject(path);
          qc.setQueryData(qk.projects, r.projects);
          return r.project;
        },
        [qc],
      ),
    ),
    removeProject: useAction(
      useCallback(
        async (id: string) => {
          await set(qk.projects, () => api.deleteProject(id))();
          void qc.invalidateQueries({ queryKey: qk.sessions });
        },
        [qc, set],
      ),
    ),
    revealProject: useAction(api.openProject),
    create: useAction(
      useCallback(
        async (projectId: string, agent: AgentId) => {
          const meta = await api.createSession(projectId, agent);
          void qc.invalidateQueries({ queryKey: qk.sessions });
          return meta;
        },
        [qc],
      ),
    ),
    send: useAction(api.sendPrompt),
    cancel: useAction(api.cancelTurn),
    update: useAction(api.updateSession),
    remove: useAction(
      useCallback(
        async (id: string) => {
          await set(qk.sessions, () => api.deleteSession(id))();
          qc.removeQueries({ queryKey: qk.session(id) });
        },
        [qc, set],
      ),
    ),
    answer: useAction(
      useCallback(
        (id: string, value: AskAnswer) => set(qk.ownerRequests, () => api.answerOwnerRequest(id, value))(),
        [set],
      ),
    ),
  };
}

// ---- 计时：全页共用一个每秒一跳的钟，所有「思考中 N 秒」「工作中 N 秒」同一帧换字 ----

const listeners = new Set<() => void>();
let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
function subscribe(cb: () => void) {
  listeners.add(cb);
  if (!timer) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      for (const l of listeners) l();
    }, 1000);
    queueMicrotask(cb);
  }
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}
const idle = () => () => {};

/** 从 start 到 end（没有 end 且 live 时到现在，每秒更新）过了多久，按词条写好；不到一秒回 undefined */
export function useDuration(start: number | undefined, end?: number, live = end === undefined): string | undefined {
  const { t } = useT();
  const ticking = live && start !== undefined && end === undefined;
  const at = useSyncExternalStore(ticking ? subscribe : idle, () => (ticking ? now : 0));
  if (start === undefined) return undefined;
  const d = duration((end ?? (ticking ? Math.max(at, Date.now() - 999) : start)) - start);
  if (!d) return undefined;
  return d.minutes > 0 ? t("chat:duration.minutes", d) : t("chat:duration.seconds", d);
}
