import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { type PushAction, type PushPreview, readPushPreviews } from "../../../server/src/contract/workspace-push.ts";
import { request } from "../lib/http.ts";
import { readWorkspaceGrantsSnapshot, type WorkspaceGrantsState } from "../lib/workspace-grants.ts";

/**
 * 工作区授权接口（docs/adr-020-工作区与工作台.md §3）：
 * 返回值全部当 unknown 逐项检查后再交给界面层（硬规矩 4）。
 */

/** 授权列表与待答卡片：客户端启动、重连后用来补出还在等的卡。 */
export async function listGrants(): Promise<WorkspaceGrantsState> {
  return readWorkspaceGrantsSnapshot(await request(ROUTES.workspaceListGrants));
}

/** 主人在宿主授权卡上的答复。 */
export async function answerGrant(requestId: string, allow: boolean): Promise<void> {
  await request(ROUTES.workspaceAnswerGrant, { body: { requestId, allow } });
}

/** 撤销插件某个项目或全部项目的授权（不传 project 表示一键全撤）。 */
export async function revokeGrant(plugin: string, project?: string): Promise<void> {
  await request(ROUTES.workspaceRevokeGrant, {
    body: project === undefined ? { plugin } : { plugin, project },
  });
}

/** 还在等主人答复的推送确认框（adr-025 §5）：启动、重连后用来补出来。 */
export async function listPushes(): Promise<PushPreview[]> {
  return readPushPreviews(await request(ROUTES.workspaceListPushes));
}

/** 主人在推送确认框里点了：推送、强制推送或取消。 */
export async function answerPush(requestId: string, action: PushAction): Promise<void> {
  await request(ROUTES.workspaceAnswerPush, { body: { requestId, action } });
}
