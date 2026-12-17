import { ERRORS } from "../../../server/src/contract/api/errors.ts";
import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import {
  type KeptSpace,
  type Project,
  type ProjectBranches,
  readKeptSpaces,
  readProject,
  readProjectBranches,
} from "../../../server/src/contract/chat/views.ts";
import { ApiError, request } from "../lib/http.ts";

/**
 * 项目设置的接口（adr-031）：环境变量（值只写不读）、基础分支、新对话开不开工作区、留着的工作区。
 * 回的都过一遍 contract 的 read*（硬规矩 4）。
 */

function must<T>(v: T | undefined): T {
  if (v === undefined) throw new ApiError(ERRORS.internal.code, ERRORS.internal.key);
  return v;
}

/** 加或改一个变量；value 不给就不动原来的值，给空串清掉 */
export async function saveVar(id: string, name: string, purpose: string, value?: string): Promise<Project> {
  return must(
    readProject(
      await request(ROUTES.projectsSaveVar, {
        body: { id, name, purpose, ...(value === undefined ? {} : { value }) },
      }),
    ),
  );
}

export async function deleteVar(id: string, name: string): Promise<Project> {
  return must(readProject(await request(ROUTES.projectsDeleteVar, { body: { id, name } })));
}

export async function listBranches(id: string): Promise<ProjectBranches> {
  return must(readProjectBranches(await request(ROUTES.projectsListBranches, { query: { id } })));
}

/** null：回到跟远端的默认分支 */
export async function saveBase(id: string, base: string | null): Promise<Project> {
  return must(readProject(await request(ROUTES.projectsSaveBase, { body: { id, base } })));
}

export async function saveWorktree(id: string, worktree: boolean): Promise<Project> {
  return must(readProject(await request(ROUTES.projectsSaveWorktree, { body: { id, worktree } })));
}

/** 要拉一次远端、量磁盘，放宽超时 */
const SLOW_MS = 60_000;

export async function listKeptSpaces(projectId: string): Promise<KeptSpace[]> {
  return readKeptSpaces(await request(ROUTES.sessionsListKeptSpaces, { query: { projectId }, timeoutMs: SLOW_MS }));
}

export async function deleteKeptSpace(projectId: string, dir: string): Promise<KeptSpace[]> {
  return readKeptSpaces(
    await request(ROUTES.sessionsDeleteKeptSpace, { body: { projectId, dir }, timeoutMs: SLOW_MS }),
  );
}
