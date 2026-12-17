import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { Handler } from "../../http/router.ts";
import type { ProjectService } from "./service.ts";

/** 项目（adr-017 §1）：路径要是字符串，存不存在由 service 查 */
const body = (raw: unknown): Record<string, unknown> =>
  typeof raw === "object" && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};

export function idOf(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 64)
    throw new ApiError(ERRORS.invalid, { field: "id" });
  return raw;
}

export const projectsApi = (service: ProjectService) => ({
  projectsList: (() => service.list()) satisfies Handler,
  /** 不带 path 就弹系统的选文件夹框；主人取消了 project 为 null */
  projectsAdd: (async ({ body: raw }) => {
    const p = body(raw).path;
    if (
      p !== undefined &&
      (typeof p !== "string" || p.length === 0 || p.length > 4096)
    )
      throw new ApiError(ERRORS.invalid, { field: "path" });
    const project = await service.add(p);
    return { project: project ?? null, projects: service.list() };
  }) satisfies Handler,
  /** 网页里选文件夹：列 path 下面的文件夹，不带 path 列个人目录 */
  projectsListFolders: (({ query }) => {
    const p = query.get("path");
    if (p !== null && (p.length === 0 || p.length > 4096))
      throw new ApiError(ERRORS.invalid, { field: "path" });
    return service.folders(p ?? undefined);
  }) satisfies Handler,
  /** 项目里的一个相对路径是文件、文件夹还是不存在（对话里点链接时分辨交给预览还是文件树） */
  projectsGetPathKind: (({ query }) => {
    const p = query.get("path");
    if (p === null || p.length === 0 || p.length > 4096)
      throw new ApiError(ERRORS.invalid, { field: "path" });
    return { kind: service.pathKind(idOf(query.get("id")), p) };
  }) satisfies Handler,
  /** 弹系统的选文件夹框（对话里「添加文件夹」，adr-031）：只选不加项目；没有桌面或取消了回 null */
  projectsPickFolder: (async () => ({
    path: (await service.pickFolder()) ?? null,
  })) satisfies Handler,
  projectsDelete: (({ body: raw }) =>
    service.delete(idOf(body(raw).id))) satisfies Handler,
  projectsOpen: (({ body: raw }) => {
    service.open(idOf(body(raw).id));
    return {};
  }) satisfies Handler,
});
