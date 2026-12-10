/**
 * 推送确认框的约定（docs/adr-025-Git写操作第一批.md §3）：宿主算出一份预览推给界面，
 * 主人在宿主画的框里点「推送」「强制推送」或取消。界面收到的当 unknown 逐项查（硬规矩 4）。
 * 只放纯函数，界面和主进程共用。
 */

export interface PushCommit {
  oid: string;
  author: string;
  /** 秒 */
  time: number;
  subject: string;
}

export interface PushFile {
  path: string;
  origPath?: string;
  /** 二进制文件没有行数 */
  added: number | null;
  deleted: number | null;
}

export interface PushPreview {
  requestId: string;
  plugin: string;
  project: { id: string; name: string };
  branch: string;
  remote: string;
  remoteBranch: string;
  /** 确认时本地分支指着的提交 */
  localOid: string;
  /** 确认时远端分支指着的提交；null 是远端还没有这个分支 */
  remoteOid: string | null;
  /** 要推上去的提交，新的在前；最多列一部分，总数看 aheadTotal */
  ahead: PushCommit[];
  aheadTotal: number;
  /** 远端有、本地没有的提交数：大于 0 时普通推送会被远端拒掉 */
  behind: number;
  files: PushFile[];
  filesTotal: number;
}

export type PushAction = "push" | "force" | "cancel";
export const PUSH_ACTIONS: readonly PushAction[] = ["push", "force", "cancel"];

/** 插件请宿主推送之后拿到的结果 */
export type PushOutcome =
  | { status: "pushed" | "forced" | "cancelled" | "stale" | "upToDate" }
  | { status: "rejected"; detail: string };

const record = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;
const str = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined;
const count = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined;
const OID = /^[0-9a-f]{40,64}$/;
const lines = (v: unknown): number | null | undefined =>
  v === null ? null : count(v);

function readCommit(raw: unknown): PushCommit | undefined {
  const r = record(raw);
  const oid = str(r?.oid, 64);
  const time = count(r?.time);
  if (!r || !oid || !OID.test(oid) || time === undefined) return undefined;
  if (typeof r.author !== "string" || typeof r.subject !== "string")
    return undefined;
  return {
    oid,
    author: r.author.slice(0, 200),
    time,
    subject: r.subject.slice(0, 500),
  };
}

function readFile(raw: unknown): PushFile | undefined {
  const r = record(raw);
  const path = str(r?.path, 4096);
  const added = lines(r?.added);
  const deleted = lines(r?.deleted);
  if (!r || !path || added === undefined || deleted === undefined)
    return undefined;
  const origPath = str(r.origPath, 4096);
  return { path, ...(origPath ? { origPath } : {}), added, deleted };
}

/** 一份推送预览；缺字段、提交号不像提交号的整份不收（确认框不能照着一份残缺的东西让主人点） */
export function readPushPreview(raw: unknown): PushPreview | undefined {
  const r = record(raw);
  const project = record(r?.project);
  const requestId = str(r?.requestId, 64);
  const plugin = str(r?.plugin, 64);
  const projectId = str(project?.id, 128);
  const projectName = str(project?.name, 200);
  const branch = str(r?.branch, 200);
  const remote = str(r?.remote, 200);
  const remoteBranch = str(r?.remoteBranch, 200);
  const localOid = str(r?.localOid, 64);
  const aheadTotal = count(r?.aheadTotal);
  const behind = count(r?.behind);
  const filesTotal = count(r?.filesTotal);
  if (
    !r ||
    !requestId ||
    !plugin ||
    !projectId ||
    !projectName ||
    !branch ||
    !remote ||
    !remoteBranch ||
    !localOid ||
    !OID.test(localOid) ||
    aheadTotal === undefined ||
    behind === undefined ||
    filesTotal === undefined ||
    !Array.isArray(r.ahead) ||
    !Array.isArray(r.files)
  )
    return undefined;
  if (
    r.remoteOid !== null &&
    !(typeof r.remoteOid === "string" && OID.test(r.remoteOid))
  )
    return undefined;
  const ahead = r.ahead.map(readCommit);
  const files = r.files.map(readFile);
  if (ahead.includes(undefined) || files.includes(undefined)) return undefined;
  return {
    requestId,
    plugin,
    project: { id: projectId, name: projectName },
    branch,
    remote,
    remoteBranch,
    localOid,
    remoteOid: r.remoteOid,
    ahead: ahead as PushCommit[],
    aheadTotal,
    behind,
    files: files as PushFile[],
    filesTotal,
  };
}

/** 一组待答的推送确认框：坏的那几份丢掉，不连累别的 */
export function readPushPreviews(raw: unknown): PushPreview[] {
  return Array.isArray(raw)
    ? raw.flatMap((item) => {
        const p = readPushPreview(item);
        return p ? [p] : [];
      })
    : [];
}
