import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { AskAnswer } from "../../../server/src/contract/chat/events.ts";
import type { Folded } from "../../../server/src/contract/chat/fold.ts";
import type { AgentId, Project, SessionMeta } from "../../../server/src/contract/chat/views.ts";
import {
  addProject,
  answerOwnerRequest,
  cancelTurn,
  createSession,
  deleteProject,
  deleteSession,
  getEnvironment,
  getSession,
  listAgents,
  listOwnerRequests,
  listProjects,
  listSessions,
  openProject,
  sendPrompt,
  updateSession,
} from "../api/chat.ts";
import { type ChatRow, foldAll, groupRows } from "../lib/chat-feed.ts";
import { qk } from "../lib/query-keys.ts";
import { useAction } from "./use-action.ts";

/**
 * 对话与项目（docs/adr-017-对话与项目.md）。清单类的经推送整张写进缓存（projects.changed、sessions.changed、
 * owner.changed）；一个对话的内容是叠好的 Folded，推送 sessions.event 接着叠（hooks/use-events.ts → lib/chat-feed.ts）。
 */

const forever = Number.POSITIVE_INFINITY;

export function useProjects(): Project[] | undefined {
  return useQuery({ queryKey: qk.projects, queryFn: listProjects, staleTime: forever }).data;
}

/** 认识的 agent 和装没装（装好新的过一分钟能看到） */
export function useAgents() {
  return useQuery({ queryKey: qk.agents, queryFn: listAgents, staleTime: 60_000 }).data;
}

/** 全部对话，最近动过的在前；给了 projectId 只要这个项目的 */
export function useSessions(projectId?: string): SessionMeta[] | undefined {
  const { data } = useQuery({ queryKey: qk.sessions, queryFn: listSessions, staleTime: forever });
  return useMemo(
    () => (projectId === undefined ? data : data?.filter((s) => s.projectId === projectId)),
    [data, projectId],
  );
}

/**
 * 一个对话：元数据（来自对话清单，推送实时更新）、叠好的内容、分好组的行。
 * running 是这一轮正在跑（发送按钮换成停止）；turnStart 给「已用 N 秒」计时。
 */
export function useChat(id: string): {
  meta: SessionMeta | undefined;
  folded: Folded | undefined;
  rows: ChatRow[];
} {
  const meta = useSessions()?.find((s) => s.id === id);
  const { data: folded } = useQuery({
    queryKey: qk.session(id),
    queryFn: async () => foldAll((await getSession(id)).events),
    staleTime: forever,
  });
  const rows = useMemo(() => (folded ? groupRows(folded.items) : []), [folded]);
  return { meta, folded, rows };
}

/** 环境信息：只在浮层打开时取；对话的配置、用量变了会作废重取 */
export function useEnvironment(id: string, enabled: boolean) {
  return useQuery({ queryKey: qk.environment(id), queryFn: () => getEnvironment(id), enabled, staleTime: 30_000 }).data;
}

/** 所有没答的主人请求（侧栏给有卡片在等的对话打标记） */
export function useOwnerRequests() {
  return useQuery({ queryKey: qk.ownerRequests, queryFn: listOwnerRequests, staleTime: forever }).data;
}

/**
 * 写操作：失败由 useAction 提示。清单类的结果直接写进缓存；一轮的进展靠推送，不在这里等。
 * addProject 不给路径就弹系统的选文件夹框，主人取消了回 null。
 */
export function useChatActions() {
  const qc = useQueryClient();
  type Args<F> = F extends (...a: infer A) => unknown ? A : never;
  const add = useAction(
    useCallback(
      async (...a: Args<typeof addProject>) => {
        const r = await addProject(...a);
        qc.setQueryData(qk.projects, r.projects);
        return r.project;
      },
      [qc],
    ),
  );
  const removeProject = useAction(
    useCallback(
      async (id: string) => {
        qc.setQueryData(qk.projects, await deleteProject(id));
        void qc.invalidateQueries({ queryKey: qk.sessions });
      },
      [qc],
    ),
  );
  const reveal = useAction(openProject);
  const create = useAction(
    useCallback(
      async (projectId: string, agent: AgentId) => {
        const meta = await createSession(projectId, agent);
        void qc.invalidateQueries({ queryKey: qk.sessions });
        return meta;
      },
      [qc],
    ),
  );
  const send = useAction(sendPrompt);
  const cancel = useAction(cancelTurn);
  const update = useAction(updateSession);
  const remove = useAction(
    useCallback(
      async (id: string) => {
        qc.setQueryData(qk.sessions, await deleteSession(id));
        qc.removeQueries({ queryKey: qk.session(id) });
      },
      [qc],
    ),
  );
  const answer = useAction(
    useCallback(
      async (id: string, value: AskAnswer) => {
        qc.setQueryData(qk.ownerRequests, await answerOwnerRequest(id, value));
      },
      [qc],
    ),
  );
  return { addProject: add, removeProject, revealProject: reveal, create, send, cancel, update, remove, answer };
}

/**
 * 从 start 到现在（或到 end）过了多少毫秒；没有 end 时每秒重画一次（「思考中 47 秒」「已运行 12 秒」）。
 * 只改文字，不触发动画。
 */
export function useElapsed(start: number | undefined, end?: number): number {
  const [now, setNow] = useState(() => Date.now());
  const ticking = start !== undefined && end === undefined;
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);
  if (start === undefined) return 0;
  return Math.max(0, (end ?? now) - start);
}
