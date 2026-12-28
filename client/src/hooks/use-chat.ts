import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import { ERRORS } from "../../../server/src/contract/api/errors.ts";
import { EMPTY_FOLD, type Folded, foldChat } from "../../../server/src/contract/chat/fold.ts";
import type { FolderListing } from "../../../server/src/contract/chat/folders.ts";
import type { AgentId, Project, SessionMeta } from "../../../server/src/contract/chat/views.ts";
import * as api from "../api/chat.ts";
import { useT } from "../i18n/use-t.ts";
import { ApiError } from "../lib/http.ts";
import { qk } from "../lib/query-keys.ts";
import { duration } from "../panels/chat/chat-panels.ts";
import { useAction } from "./use-action.ts";

/**
 * 对话与项目（docs/adr-017-对话与项目.md）。清单类的经推送写进缓存（projects.changed、sessions.changed 是整张，sessions.meta 是单个对话那一条、
 * owner.changed）；一个对话的内容是叠好的 Folded，推送 sessions.event 接着叠（hooks/use-events.ts → contract 的 applyPush）。
 */

const forever = Number.POSITIVE_INFINITY;

/**
 * 项目清单经推送更新（projects.changed），只有「文件夹不在了」（missing）是服务端列出时现查的、
 * 文件夹消失或回来不会推：窗口回到前面时重取一次，放回文件夹再切回来标记就消掉
 */
export const useProjects = (): Project[] | undefined =>
  useQuery({ queryKey: qk.projects, queryFn: api.listProjects, staleTime: forever, refetchOnWindowFocus: "always" })
    .data;

/** 网页选文件夹：按路径列子文件夹，失败不重试以便立刻给出错误提示 */
export function useFolderListing(path: string | undefined, enabled: boolean) {
  return useQuery<FolderListing>({
    queryKey: qk.folders(path),
    queryFn: async () => {
      const listing = await api.listFolders(path);
      if (!listing) throw new ApiError(ERRORS.internal.code, ERRORS.internal.key);
      return listing;
    },
    enabled,
    retry: false,
    staleTime: 5_000,
  });
}

/** 认识的 agent 和装没装（装好新的过一分钟能看到） */
export const useAgents = () => useQuery({ queryKey: qk.agents, queryFn: api.listAgents, staleTime: 60_000 }).data;

/** 别的 agent 派出来的子对话不算主人自己开的 */
const topLevel = (list: SessionMeta[]) => list.filter((s) => s.parent === undefined);

/** 主人自己开的对话，最近动过的在前（「对话」页、关于页的计数用） */
export const useSessions = (): SessionMeta[] | undefined =>
  useQuery({ queryKey: qk.sessions, queryFn: api.listSessions, staleTime: forever, select: topLevel }).data;

/** 全部对话（含子对话）：侧栏把子对话挂在上级下面（product.md 第 145 条）、对话面板表、调用记录用 */
export const useAllSessions = (): SessionMeta[] | undefined =>
  useQuery({ queryKey: qk.sessions, queryFn: api.listSessions, staleTime: forever }).data;

/**
 * 只要一个对话的元数据（清单里那条，推送实时更新），不拉它的内容：派遣卡片按下级 id 取角色和这一路活的状态用。
 * id 为空、清单里没有都回 undefined
 */
export function useSessionMeta(id: string | undefined): SessionMeta | undefined {
  const pick = useCallback((list: SessionMeta[]) => list.find((s) => s.id === id) ?? null, [id]);
  return (
    useQuery({ queryKey: qk.sessions, queryFn: api.listSessions, staleTime: forever, select: pick, enabled: !!id })
      .data ?? undefined
  );
}

/** 一个对话：元数据（对话清单里那条，推送实时更新）和叠好的内容 */
export function useChat(id: string): {
  meta: SessionMeta | undefined;
  /** 对话清单取到没有：没取到时「找不到这个对话」还不能下结论 */
  listed: boolean;
  folded: Folded | undefined;
  /** 正文没取到（不是空对话）：界面画「没取到 + 重试」，不能一直转圈 */
  failed: boolean;
  retrying: boolean;
  retry(): void;
} {
  // 只订自己那一条：清单每次推送都是新数组，但没变的那几条还是原来的对象（react-query 的结构共享），
  // 别的对话在跑、在改标题时这个面板不跟着重画
  const pick = useCallback((list: SessionMeta[]) => list.find((s) => s.id === id) ?? null, [id]);
  const found = useQuery({ queryKey: qk.sessions, queryFn: api.listSessions, staleTime: forever, select: pick }).data;
  const meta = found ?? undefined;
  const listed = found !== undefined;
  const content = useQuery({
    queryKey: qk.session(id),
    queryFn: async () => foldChat((await api.getSession(id)).events, EMPTY_FOLD),
    staleTime: forever,
    // 叠的结果没变的条目本来就原样复用；默认的深比较每推一批都把几百条连正文走一遍（100 轮时 12 µs → 2.5 µs）
    structuralSharing: false,
  });
  return {
    meta,
    listed,
    folded: content.data,
    failed: content.isError && content.data === undefined,
    retrying: content.isFetching,
    retry: () => void content.refetch(),
  };
}

/** 环境信息：只在浮层打开时取；对话的配置、用量变了会作废重取 */
export const useEnvironment = (id: string, enabled: boolean) =>
  useQuery({ queryKey: qk.environment(id), queryFn: () => api.getEnvironment(id), enabled, staleTime: 30_000 }).data;

/** 同上，另带「没取到」和重试：浮层要画出错的样子，不能一直转圈 */
export function useEnvironmentState(id: string, enabled: boolean) {
  const q = useQuery({
    queryKey: qk.environment(id),
    queryFn: () => api.getEnvironment(id),
    enabled,
    staleTime: 30_000,
  });
  return {
    env: q.data,
    failed: q.isError && q.data === undefined,
    retrying: q.isFetching,
    retry: () => void q.refetch(),
  };
}

/** 对话清单取到没有、失败了没有（对话管理面板用） */
export function useSessionsState() {
  const q = useQuery({ queryKey: qk.sessions, queryFn: api.listSessions, staleTime: forever, select: topLevel });
  return {
    sessions: q.data,
    failed: q.isError && q.data === undefined,
    retrying: q.isFetching,
    retry: () => void q.refetch(),
  };
}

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
    steer: useAction(api.steerTurn),
    queue: useAction(api.queuePrompt),
    take: useAction(api.takeQueued),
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
    answer: useAction(api.answerOwnerRequest),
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
