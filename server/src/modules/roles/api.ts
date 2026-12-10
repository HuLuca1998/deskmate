import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { Handler } from "../../http/router.ts";
import type { RoleService } from "./service.ts";

/** 子代理的角色（adr-026 §3.9）：主人在菜单里配的那几样；字段的检查在 service 里 */
const body = (raw: unknown): Record<string, unknown> =>
  typeof raw === "object" && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};

const textOf = (raw: unknown, field: string): string => {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 64)
    throw new ApiError(ERRORS.invalid, { field });
  return raw;
};

export const rolesApi = (service: RoleService) => ({
  /** 全部角色，和每个角色的调用次数、平均分 */
  rolesList: (() => service.view()) satisfies Handler,
  /** 新建或改一个：带 code 是改（没有这个 code 就按它建），不带是新建 */
  rolesSave: (({ body: raw }) => {
    const role = service.save(body(raw), "owner");
    return { role, ...service.view() };
  }) satisfies Handler,
  rolesDelete: (({ body: raw }) =>
    service.remove(textOf(body(raw).code, "code"))) satisfies Handler,
  /** 主人给某一次调用另打一个分 */
  rolesUpdateCall: (({ body: raw }) => {
    const b = body(raw);
    return service.ownerRate(textOf(b.id, "id"), b.score);
  }) satisfies Handler,
});
