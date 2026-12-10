import { PLUGIN_ID } from "../../../server/src/contract/plugins/manifest.ts";

/** 单个插件对单个项目的已授予能力（server/src/modules/workspace/grants.ts）；gitWrite 是更新、推送（adr-025） */
export type WorkspaceCap = "files" | "git" | "gitWrite";

export interface WorkspaceCaps {
  files: boolean;
  git: boolean;
  /** 给了才有这一项（和宿主存的一样） */
  gitWrite?: true;
}

export interface WorkspaceGrant {
  plugin: string;
  source: string;
  project: string;
  files: boolean;
  git: boolean;
  gitWrite?: true;
  at: number;
}

/** 宿主推来的待答授权请求（workspace.grantRequested 与 listGrants().pending） */
export interface WorkspaceGrantRequest {
  requestId: string;
  plugin: string;
  project: {
    id: string;
    name: string;
    path: string;
  };
  caps: WorkspaceCaps;
}

export interface WorkspaceGrantsState {
  grants: WorkspaceGrant[];
  pending: WorkspaceGrantRequest[];
}

export const EMPTY_WORKSPACE_GRANTS: WorkspaceGrantsState = {
  grants: [],
  pending: [],
};

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function nonEmpty(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= max ? value : undefined;
}

/** 逐项检查一条已授权限记录，字段不合法直接丢弃（硬规矩 4）。 */
export function readWorkspaceGrant(raw: unknown): WorkspaceGrant | undefined {
  const r = record(raw);
  if (!r) return undefined;
  const plugin = nonEmpty(r.plugin, 64);
  const source = nonEmpty(r.source, 500);
  const project = nonEmpty(r.project, 256);
  if (
    !plugin ||
    !PLUGIN_ID.test(plugin) ||
    !source ||
    !project ||
    typeof r.files !== "boolean" ||
    typeof r.git !== "boolean" ||
    typeof r.at !== "number" ||
    !Number.isFinite(r.at) ||
    r.at < 0
  ) {
    return undefined;
  }
  return {
    plugin,
    source,
    project,
    files: r.files,
    git: r.git,
    ...(r.gitWrite === true ? { gitWrite: true as const } : {}),
    at: r.at,
  };
}

/** 检查授权列表（既接数组也接 { grants } 信封）；同插件同项目只留最新一条，按授权时间倒序。 */
export function readWorkspaceGrants(raw: unknown): WorkspaceGrant[] {
  const list = Array.isArray(raw) ? raw : record(raw)?.grants;
  if (!Array.isArray(list)) return [];
  const byKey = new Map<string, WorkspaceGrant>();
  for (const item of list) {
    const g = readWorkspaceGrant(item);
    if (!g) continue;
    const key = `${g.plugin}\0${g.project}`;
    const prev = byKey.get(key);
    if (!prev || prev.at <= g.at) byKey.set(key, g);
  }
  return [...byKey.values()].sort((a, b) => b.at - a.at || a.project.localeCompare(b.project));
}

/** 逐项检查一条待答授权卡；读文件、读 Git、Git 写至少要了一样才有效。 */
export function readGrantRequest(raw: unknown): WorkspaceGrantRequest | undefined {
  const r = record(raw);
  if (!r) return undefined;
  const requestId = nonEmpty(r.requestId, 128);
  const plugin = nonEmpty(r.plugin, 64);
  const proj = record(r.project);
  const caps = record(r.caps);
  if (!requestId || !plugin || !PLUGIN_ID.test(plugin) || !proj || !caps) return undefined;
  const id = nonEmpty(proj.id, 256);
  const name = nonEmpty(proj.name, 256);
  const projectPath = nonEmpty(proj.path, 4096);
  if (!id || !name || !projectPath) return undefined;
  if (typeof caps.files !== "boolean" || typeof caps.git !== "boolean") return undefined;
  const gitWrite = caps.gitWrite === true;
  if (!caps.files && !caps.git && !gitWrite) return undefined;
  return {
    requestId,
    plugin,
    project: { id, name, path: projectPath },
    caps: { files: caps.files, git: caps.git, ...(gitWrite ? { gitWrite: true as const } : {}) },
  };
}

/** 检查 workspace.grantClosed 推送负载。 */
export function readGrantClosed(raw: unknown): string | undefined {
  return nonEmpty(record(raw)?.requestId, 128);
}

/**
 * 往待答队列合入一条卡片并去重：
 * - 同一 requestId 不重复排；
 * - 同一「插件 × 项目」已在等时原地替换，不叠两张卡（与宿主 GrantRequests 约束一致）；
 * - 其余按到达顺序排在末尾（先进先答）。
 */
export function upsertPendingRequest(
  list: readonly WorkspaceGrantRequest[],
  incoming: WorkspaceGrantRequest,
): WorkspaceGrantRequest[] {
  const index = list.findIndex(
    (item) =>
      item.requestId === incoming.requestId ||
      (item.plugin === incoming.plugin && item.project.id === incoming.project.id),
  );
  if (index === -1) return [...list, incoming];
  const next = [...list];
  next[index] = incoming;
  return next;
}

/** 从待答队列撤掉已关闭的卡片。 */
export function removePendingRequest(
  list: readonly WorkspaceGrantRequest[],
  requestId: string,
): WorkspaceGrantRequest[] {
  if (!list.some((item) => item.requestId === requestId)) return [...list];
  return list.filter((item) => item.requestId !== requestId);
}

/** 对批量 pending 列表逐项校验并去重（用于启动、重连后的 listGrants 补卡）。 */
export function dedupePendingRequests(raw: unknown): WorkspaceGrantRequest[] {
  if (!Array.isArray(raw)) return [];
  let out: WorkspaceGrantRequest[] = [];
  for (const item of raw) {
    const req = readGrantRequest(item);
    if (req) out = upsertPendingRequest(out, req);
  }
  return out;
}

/** 检查 GET /api/v1/workspace/listGrants 的完整返回。 */
export function readWorkspaceGrantsSnapshot(raw: unknown): WorkspaceGrantsState {
  const r = record(raw);
  if (!r) return { grants: [], pending: [] };
  return {
    grants: readWorkspaceGrants(r.grants),
    pending: dedupePendingRequests(r.pending),
  };
}

/** 收到 workspace.grantRequested 时更新缓存状态。 */
export function applyGrantRequested(
  prev: WorkspaceGrantsState | undefined,
  incoming: WorkspaceGrantRequest,
): WorkspaceGrantsState {
  const base = prev ?? EMPTY_WORKSPACE_GRANTS;
  return {
    grants: base.grants,
    pending: upsertPendingRequest(base.pending, incoming),
  };
}

/** 收到 workspace.grantClosed 时更新缓存状态。 */
export function applyGrantClosed(prev: WorkspaceGrantsState | undefined, requestId: string): WorkspaceGrantsState {
  const base = prev ?? EMPTY_WORKSPACE_GRANTS;
  return {
    grants: base.grants,
    pending: removePendingRequest(base.pending, requestId),
  };
}

/** 收到 workspace.grantsChanged 时更新缓存状态（保留当前 pending 队列）。 */
export function applyGrantsChanged(
  prev: WorkspaceGrantsState | undefined,
  grants: WorkspaceGrant[],
): WorkspaceGrantsState {
  const base = prev ?? EMPTY_WORKSPACE_GRANTS;
  return {
    grants,
    pending: base.pending,
  };
}

/** 从当前队列挑出该展示的卡片：若选中的 requestId 还在就留在原卡，否则退回队首。 */
export function pickActiveRequest(
  pending: readonly WorkspaceGrantRequest[],
  selectedId: string | undefined,
): { request: WorkspaceGrantRequest; index: number } | undefined {
  if (pending.length === 0) return undefined;
  const idx = selectedId ? pending.findIndex((item) => item.requestId === selectedId) : -1;
  const index = Math.max(idx, 0);
  const request = pending[index];
  return request ? { request, index } : undefined;
}

/** 在多张待答卡片之间循环切换。 */
export function stepRequestId(
  pending: readonly WorkspaceGrantRequest[],
  currentId: string | undefined,
  delta: -1 | 1,
): string | undefined {
  if (pending.length === 0) return undefined;
  const current = pickActiveRequest(pending, currentId);
  const start = current ? current.index : 0;
  const next = (start + delta + pending.length) % pending.length;
  return pending[next]?.requestId;
}
