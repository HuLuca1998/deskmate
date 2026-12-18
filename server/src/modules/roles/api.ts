import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { rec } from "../../http/input.ts";
import type { Handler } from "../../http/router.ts";
import type { RoleService } from "./service.ts";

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
    const role = service.save(rec(raw), "owner");
    return { role, ...service.view() };
  }) satisfies Handler,
  rolesDelete: (({ body: raw }) =>
    service.remove(textOf(rec(raw).code, "code"))) satisfies Handler,
  /** 主人给某一次调用另打一个分 */
  rolesUpdateCall: (({ body: raw }) => {
    const b = rec(raw);
    return service.ownerRate(textOf(b.id, "id"), b.score);
  }) satisfies Handler,
});
