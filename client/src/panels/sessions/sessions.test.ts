import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, SessionMeta } from "../../../../server/src/contract/chat/views.ts";
import {
  matches,
  requestSessionsScope,
  scopeOf,
  sessionsView,
  subscribeSessionsScope,
  takeSessionsScope,
} from "./sessions.ts";

const project = (id: string, name: string): Project => ({ id, name, path: `/p/${id}`, addedAt: 0 });
const session = (
  id: string,
  projectId: string,
  title: string,
  updatedAt: number,
  archivedAt?: number,
): SessionMeta => ({
  id,
  projectId,
  agent: "codex",
  title,
  createdAt: 0,
  updatedAt,
  status: "idle",
  config: [],
  ...(archivedAt === undefined ? {} : { archivedAt }),
});

const projects = [project("a", "Deskmate"), project("b", "live-relay")];
const sessions = [
  session("1", "a", "性能提速", 10),
  session("2", "b", "代理服务", 30),
  session("3", "a", "", 20),
  session("4", "a", "旧的讨论", 5, 100),
  session("5", "b", "早归档的", 50, 40),
  session("6", "gone", "项目没了", 1),
  session("7", "b", "零点归档", 2, 0),
];
const view = (o: { tab?: "active" | "archived"; query?: string; projectId?: string }) =>
  sessionsView(sessions, projects, {
    tab: o.tab ?? "active",
    query: o.query ?? "",
    projectId: o.projectId,
    untitled: "新对话",
  });
const ids = (v: ReturnType<typeof view>) => v.rows.map((r) => r.session.id);

test("两栏：活跃按最近动过排，已归档按归档时间排；计数只看项目不看搜索", () => {
  assert.deepEqual(ids(view({})), ["2", "3", "1", "6"]);
  assert.deepEqual(
    ids(view({ tab: "archived" })),
    ["4", "5", "7"],
    "刚归档的在上面，不按最近动过；归档时间是 0 也算归档",
  );
  assert.deepEqual(view({ query: "性能" }).counts, { active: 4, archived: 3 });
  assert.equal(view({}).rows.find((r) => r.session.id === "6")?.project, undefined, "项目没了的照样列，项目名空着");
  assert.equal(view({}).rows[0]?.project?.name, "live-relay");
});

test("按项目筛：两栏和计数都只算这个项目的", () => {
  assert.deepEqual(ids(view({ projectId: "a" })), ["3", "1"]);
  assert.deepEqual(view({ projectId: "a" }).counts, { active: 2, archived: 1 });
  assert.deepEqual(ids(view({ projectId: "a", tab: "archived" })), ["4"]);
});

test("搜索：几个词都要有，标题或项目名里都行，不分大小写，没标题的按「新对话」找", () => {
  assert.equal(matches("性能提速", "Deskmate", "deskMATE 性能"), true);
  assert.equal(matches("性能提速", "Deskmate", "性能 relay"), false);
  assert.equal(matches("x", "y", "   "), true, "只有空格等于没搜");
  assert.deepEqual(ids(view({ query: "relay" })), ["2"]);
  assert.deepEqual(ids(view({ query: "新对话" })), ["3"]);
});

test("从侧栏请求只看某个项目：通知一次，取一次就没了", () => {
  let heard = 0;
  const off = subscribeSessionsScope(() => heard++);
  requestSessionsScope("a");
  assert.equal(heard, 1);
  assert.deepEqual(takeSessionsScope(), { projectId: "a" });
  assert.equal(takeSessionsScope(), undefined);
  requestSessionsScope(undefined);
  assert.deepEqual(takeSessionsScope(), { projectId: undefined }, "看全部也是一次请求");
  off();
  requestSessionsScope("b");
  assert.equal(heard, 2, "退订后不再通知");
  takeSessionsScope();
});

test("按项目筛：项目被移除了退回看全部；项目表还没取回来时照旧", () => {
  assert.equal(scopeOf("a", projects), "a");
  assert.equal(scopeOf("gone", projects), undefined, "不然筛选条没了、列表一直是空的");
  assert.equal(scopeOf("gone", undefined), "gone");
  assert.equal(scopeOf(undefined, projects), undefined);
});
