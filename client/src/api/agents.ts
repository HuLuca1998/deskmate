import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import {
  type AgentSettings,
  readAgentSettingsList,
  type SetAgentDefault,
} from "../../../server/src/contract/chat/agents.ts";
import type { AgentId } from "../../../server/src/contract/chat/views.ts";
import { request } from "../lib/http.ts";

/** 每个 agent 的设置（adr-019）：模型表的缓存、新对话的默认值 */

const list = (raw: unknown): AgentSettings[] => readAgentSettingsList(raw);

/** 装了却还没模型表的，服务端这时在后台开始拉（refreshing 为 true），拉完推 agents.changed */
export const listAgentSettings = async () => list(await request(ROUTES.agentsListSettings));
/** 后台重拉模型表，马上回 */
export const refreshAgentCatalog = async (agent: AgentId) =>
  list(await request(ROUTES.agentsRefreshCatalog, { body: { agent } }));
/** 设一项默认值；value 为 null 是清掉（回到 agent 自己的默认） */
export const setAgentDefault = async (p: SetAgentDefault) =>
  list(await request(ROUTES.agentsUpdateDefault, { body: p }));
