import type { Project, SessionMeta } from "../../../../server/src/contract/chat/views.ts";

/**
 * 「对话」页的纯逻辑（不引 React，有测试）：分活跃、已归档两栏，按项目筛、按字搜，排好顺序。
 * 参考 Claude 桌面版的「会话」页（活跃 / 已归档）和 Codex 的归档列表（带日期和项目），product.md 第 90 条 2026-12-04 追加。
 */

export type SessionsTab = "active" | "archived";

export interface SessionRowData {
  session: SessionMeta;
  project: Project | undefined;
}

export interface SessionsView {
  rows: SessionRowData[];
  /** 两栏各有几条：只按项目筛，不按搜索的字（切栏前就知道那边有没有东西） */
  counts: Record<SessionsTab, number>;
}

const tabOf = (s: SessionMeta): SessionsTab => (s.archivedAt === undefined ? "active" : "archived");

/** 搜索：空格分开的几个词都要出现在标题或项目名里，不分大小写；没标题的按 untitled 算 */
export function matches(title: string, projectName: string, query: string): boolean {
  const hay = `${title} ${projectName}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => hay.includes(word));
}

export function sessionsView(
  sessions: readonly SessionMeta[] | undefined,
  projects: readonly Project[] | undefined,
  opts: { tab: SessionsTab; query: string; projectId?: string | undefined; untitled: string },
): SessionsView {
  const byId = new Map((projects ?? []).map((p) => [p.id, p]));
  const scoped = (sessions ?? []).filter((s) => !opts.projectId || s.projectId === opts.projectId);
  const counts = { active: 0, archived: 0 };
  for (const s of scoped) counts[tabOf(s)]++;
  // 活跃的按最近动过排；已归档的按归档时间排，刚归档的在最上面
  const when = (s: SessionMeta) => (opts.tab === "archived" ? (s.archivedAt ?? 0) : s.updatedAt);
  const rows = scoped
    .filter((s) => tabOf(s) === opts.tab)
    .map((session) => ({ session, project: byId.get(session.projectId) }))
    .filter(({ session, project }) => matches(session.title.trim() || opts.untitled, project?.name ?? "", opts.query))
    .sort((a, b) => when(b.session) - when(a.session));
  return { rows, counts };
}

/** 真正按哪个项目筛：筛着的项目被移除了就退回看全部；项目表还没取回来时照旧 */
export function scopeOf(projectId: string | undefined, projects: readonly Project[] | undefined): string | undefined {
  if (!projectId || projects === undefined) return projectId;
  return projects.some((p) => p.id === projectId) ? projectId : undefined;
}

// ---- 从别处（侧栏项目的「查看全部对话」）打开这一页时带上要筛的项目 ----

let pending: { projectId: string | undefined } | undefined;
const listeners = new Set<() => void>();

/** 请「对话」页换成只看某个项目（undefined 是看全部）；页没开着时等它打开后来取 */
export function requestSessionsScope(projectId: string | undefined): void {
  pending = { projectId };
  for (const notify of listeners) notify();
}

/** 取走最近一次请求（取一次就没了）；没有请求回 undefined */
export function takeSessionsScope(): { projectId: string | undefined } | undefined {
  const next = pending;
  pending = undefined;
  return next;
}

export function subscribeSessionsScope(notify: () => void): () => void {
  listeners.add(notify);
  return () => listeners.delete(notify);
}
