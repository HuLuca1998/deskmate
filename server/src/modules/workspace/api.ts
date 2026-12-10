import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { PLUGIN_ID } from "../../contract/plugins/manifest.ts";
import { PUSH_ACTIONS } from "../../contract/workspace-push.ts";
import type { Handler } from "../../http/router.ts";
import type { WorkspaceService } from "./service.ts";

function record(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new ApiError(ERRORS.invalid, { field: "body" });
  return body as Record<string, unknown>;
}
/** 主人才能答复与撤销授权，插件协议不暴露这些入口。 */
export const workspaceApi = (service: WorkspaceService | undefined) => {
  const get = () => {
    if (!service) throw new ApiError(ERRORS.notFound);
    return service;
  };
  return {
    workspaceListGrants: (() => get().listGrants()) satisfies Handler,
    workspaceAnswerGrant: (({ body }) => {
      const r = record(body);
      if (typeof r.requestId !== "string")
        throw new ApiError(ERRORS.invalid, { field: "requestId" });
      if (typeof r.allow !== "boolean")
        throw new ApiError(ERRORS.invalid, { field: "allow" });
      get().requests.answer(r.requestId, r.allow);
      return null;
    }) satisfies Handler,
    workspaceRevokeGrant: (({ body }) => {
      const r = record(body);
      if (typeof r.plugin !== "string" || !PLUGIN_ID.test(r.plugin))
        throw new ApiError(ERRORS.invalid, { field: "plugin" });
      if (
        r.project !== undefined &&
        (typeof r.project !== "string" || !r.project)
      )
        throw new ApiError(ERRORS.invalid, { field: "project" });
      get().grants.revoke(r.plugin, r.project as string | undefined);
      return null;
    }) satisfies Handler,
    /** 还在等主人答复的推送确认框：重连、重开窗口后补出来（adr-025 §5） */
    workspaceListPushes: (() => get().pushes.pending()) satisfies Handler,
    /** 主人在推送确认框里点了：推送、强制推送或取消 */
    workspaceAnswerPush: (({ body }) => {
      const r = record(body);
      const action = PUSH_ACTIONS.find((a) => a === r.action);
      if (typeof r.requestId !== "string")
        throw new ApiError(ERRORS.invalid, { field: "requestId" });
      if (!action) throw new ApiError(ERRORS.invalid, { field: "action" });
      get().pushes.answer(r.requestId, action);
      return null;
    }) satisfies Handler,
  };
};
