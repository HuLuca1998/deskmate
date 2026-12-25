import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { rec } from "../../http/input.ts";
import type { Handler } from "../../http/router.ts";
import type { JobService } from "./service.ts";

/** 外部管理者派活的接口（adr-036）：设置里的连接和名额、活单的清单和详情、主人代答和停 */

const cursor = (raw: string | null): number => {
  const n = Number(raw ?? 0);
  if (!Number.isInteger(n) || n < 0)
    throw new ApiError(ERRORS.invalid, { field: "after" });
  return n;
};

export const jobsApi = (service: JobService) => ({
  /** 全部连接、活单、设置和最新的事件序号 */
  jobsGetState: (() => service.state()) satisfies Handler,
  /** 一条活单的详情（状态、三栏结果、现场） */
  jobsGetJob: (({ query }) =>
    service.detail(query.get("job"))) satisfies Handler,
  /** 某个管理者的事件：?manager=&after=（命令行 jobs tail / wait 用） */
  jobsListEvents: (({ query }) => {
    const manager = query.get("manager") ?? "";
    if (!/^m_[a-z0-9]{1,20}$/.test(manager))
      throw new ApiError(ERRORS.invalid, { field: "manager" });
    return service.events(
      manager,
      cursor(query.get("after")),
      Math.min(500, Number(query.get("limit") ?? 200) || 200),
    );
  }) satisfies Handler,
  /** 发一个连接：{ projectId, ceiling, label } */
  jobsCreateManager: (({ body }) =>
    service.createManager(rec(body))) satisfies Handler,
  /** 改连接的权限上限、名字：{ id, ceiling?, label? } */
  jobsUpdateManager: (({ body }) =>
    service.updateManager(rec(body))) satisfies Handler,
  /** 撤一个连接：{ id } */
  jobsDeleteManager: (({ body }) => {
    service.deleteManager(rec(body).id);
    return service.state();
  }) satisfies Handler,
  /** 名额、池、执行机、默认时限 */
  jobsSaveSettings: (({ body }) =>
    service.saveSettings(body)) satisfies Handler,
  /** 主人代答一条请求：{ job, ask, decision } */
  jobsAnswerAsk: (({ body }) => {
    service.ownerAnswer(rec(body));
    return service.state();
  }) satisfies Handler,
  /** 主人停一路：{ job, mode: graceful | now } */
  jobsCancelJob: (async ({ body }) => {
    await service.ownerCancel(rec(body));
    return service.state();
  }) satisfies Handler,
  /** 主人关一路：{ job }。在跑的先马上停；不要求评分 */
  jobsCloseJob: (async ({ body }) => {
    await service.ownerClose(rec(body));
    return service.state();
  }) satisfies Handler,
});
