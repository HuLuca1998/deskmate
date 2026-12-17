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
  /** 弹系统的选文件夹框（对话里「添加文件夹」，adr-033）：只选不加项目；没有桌面或取消了回 null */
  projectsPickFolder: (async () => ({
    path: (await service.pickFolder()) ?? null,
  })) satisfies Handler,
  /**
   * 加或改一条环境变量（adr-031 §2）：value 给了就存值（空串清掉值），不给只改用途。
   * 回的项目里只有名字、用途和「填过没有」，值不回
   */
  projectsSaveVar: (async ({ body: raw }) => {
    const b = body(raw);
    const purpose = b.purpose ?? "";
    if (typeof b.name !== "string")
      throw new ApiError(ERRORS.invalid, { field: "name" });
    if (typeof purpose !== "string")
      throw new ApiError(ERRORS.invalid, { field: "purpose" });
    if (b.value !== undefined && typeof b.value !== "string")
      throw new ApiError(ERRORS.invalid, { field: "value" });
    return service.setVar(
      idOf(b.id),
      b.name,
      purpose.trim(),
      b.value as string | undefined,
    );
  }) satisfies Handler,
  projectsDeleteVar: (({ body: raw }) => {
    const b = body(raw);
    if (typeof b.name !== "string")
      throw new ApiError(ERRORS.invalid, { field: "name" });
    return service.deleteVar(idOf(b.id), b.name);
  }) satisfies Handler,
  /** 选基础分支用（adr-031 §3）：分支清单、远端默认、主人选过的 */
  projectsListBranches: (({ query }) =>
    service.branches(idOf(query.get("id")))) satisfies Handler,
  /** 手动选基础分支；base 为 null 回到跟远端 */
  projectsSaveBase: (({ body: raw }) => {
    const b = body(raw);
    if (b.base !== null && typeof b.base !== "string")
      throw new ApiError(ERRORS.invalid, { field: "base" });
    return service.setBase(idOf(b.id), b.base);
  }) satisfies Handler,
  /** 新对话开不开独立工作区 */
  projectsSaveWorktree: (({ body: raw }) => {
    const b = body(raw);
    if (typeof b.worktree !== "boolean")
      throw new ApiError(ERRORS.invalid, { field: "worktree" });
    return service.setWorktree(idOf(b.id), b.worktree);
  }) satisfies Handler,
  projectsDelete: (({ body: raw }) =>
    service.delete(idOf(body(raw).id))) satisfies Handler,
  projectsOpen: (({ body: raw }) => {
    service.open(idOf(body(raw).id));
    return {};
  }) satisfies Handler,
});
