import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { type ProjectResourceGroup, readResourceGroups } from "../../../server/src/contract/resources.ts";
import { request } from "../lib/http.ts";

/** 项目资源（adr-032 §4）：插件报的清单 + 这个项目勾了哪些；回的都过一遍 contract 的检查（硬规矩 4） */
export async function listResources(project: string): Promise<ProjectResourceGroup[]> {
  return readResourceGroups(await request(ROUTES.resourcesList, { query: { project } }));
}

/** 存一个插件下勾了哪些；回这个项目的整张表 */
export async function saveResources(project: string, plugin: string, ids: string[]): Promise<ProjectResourceGroup[]> {
  return readResourceGroups(await request(ROUTES.resourcesSave, { body: { project, plugin, ids } }));
}
