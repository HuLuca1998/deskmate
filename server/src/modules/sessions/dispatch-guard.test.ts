import assert from "node:assert/strict";
import { test } from "node:test";
import { agy } from "../../chat/agents/agy.ts";
import { codex } from "../../chat/agents/codex.ts";
import {
  accessOf,
  capChosen,
  covers,
  needed,
} from "../../chat/dispatch/access.ts";
import { tick, tree } from "./dispatch-harness.test.ts";
import { until } from "./harness.test.ts";

/** 上级替下级放行时的护栏（adr-026 §3.5）：超出上级自己那一档的放行先过主人 */

type Events = { events: Record<string, unknown>[] };

/**
 * 起一个要权限的下级，回它的 id 和那条请求的编号。
 * 没写模式的角色（worker）派出去是上级那一档；要一个比上级低的下级，用写了只读的角色（reviewer）
 */
async function asking(
  t: Awaited<ReturnType<typeof tree>>,
  from = t.lead,
  role?: string,
) {
  const waiting = t.call(from, "wait", { timeout_s: 5 });
  const child = await t.start(from, "TASK:perm", role);
  const got = (await waiting) as Events;
  assert.equal(got.events[0]?.type, "needs_decision");
  return { child, request: got.events[0]?.request_id };
}

test("权限档：想一想不用核；读和搜要 auto（来问就是超出了平常的范围）；改文件要 edit、跑命令要 auto；请求的人自己那一档本来就够还来问的要 full", () => {
  assert.equal(needed("think", "ask"), undefined);
  assert.equal(needed("read", "ask"), "auto");
  assert.equal(needed("search", "edit"), "auto");
  assert.equal(needed("read", "full"), "auto");
  assert.equal(needed("edit", "ask"), "edit");
  assert.equal(needed("delete", "ask"), "edit");
  assert.equal(needed("edit", "edit"), "full");
  assert.equal(needed("execute", "ask"), "auto");
  assert.equal(needed("execute", "edit"), "auto");
  assert.equal(needed("execute", "auto"), "full");
  assert.equal(needed("fetch", "ask"), "auto");
  assert.equal(needed(undefined, "ask"), "auto");
  assert.ok(covers("auto", "edit") && covers("full", "full"));
  assert.ok(!covers("edit", "auto") && !covers("ask", "edit"));
});

test("权限档从配置项里读：两家各自的模式名换成四档；没有这一项、认不出的按最低一档", () => {
  const mode = (value: string) => [
    { id: "model", category: "model", value: "agent-full-access" },
    { id: "mode", category: "mode", value },
  ];
  assert.ok(codex.access && agy.access);
  assert.equal(accessOf(mode("read-only"), codex.access), "ask");
  assert.equal(accessOf(mode("workspace-write"), codex.access), "edit");
  assert.equal(accessOf(mode("agent"), codex.access), "auto");
  assert.equal(accessOf(mode("agent-full-access"), codex.access), "full");
  assert.equal(accessOf(mode("default"), agy.access), "ask");
  assert.equal(accessOf(mode("plan"), agy.access), "ask");
  assert.equal(accessOf(mode("accept-edits"), agy.access), "edit");
  assert.equal(accessOf(mode("auto"), agy.access), "auto");
  // 认不出的、没有这一项的、适配没写的
  assert.equal(accessOf(mode("yolo"), codex.access), "ask");
  assert.equal(accessOf([mode("agent")[0] ?? never()], codex.access), "ask");
  assert.equal(accessOf(mode("agent"), undefined), "ask");
});
const never = (): never => assert.fail();

test("上级的档够：放行直接生效，主人没有卡片", async () => {
  const t = await tree({ leadMode: "agent" });
  assert.equal(t.sessions.access(t.lead), "auto");
  // 下级是只读档（reviewer）：它要删文件，上级这一档够替它点头
  const { request } = await asking(t, t.lead, "reviewer");
  const done = t.call(t.lead, "wait", { timeout_s: 5 });
  assert.deepEqual(
    await t.call(t.lead, "answer", { request_id: request, decision: "allow" }),
    { answered: request },
  );
  assert.match(String(((await done) as Events).events[0]?.report), /"yes"/);
  assert.deepEqual(t.owner.list(), []);
  t.sessions.shutdown();
});

test("上级的档不够：放行先过主人，卡片开在上级的对话里、写明替谁要的；主人同意才生效", async () => {
  const t = await tree({ leadMode: "read-only" });
  assert.equal(t.sessions.access(t.lead), "ask");
  const { child, request } = await asking(t);
  const done = t.call(t.lead, "wait", { timeout_s: 5 });
  const answering = t.call(t.lead, "answer", {
    request_id: request,
    decision: "allow",
  });
  const card = await until(() => t.owner.list()[0]);
  assert.equal(card.sessionId, t.lead);
  assert.equal(card.ask.kind, "permission");
  assert.match(
    card.ask.kind === "permission" ? card.ask.title : "",
    /^\[helper worker\] rm b\.txt$/,
  );
  // 主人还没点头：下级还等着，没拿到答复
  await tick(40);
  assert.ok(!t.sessions.get(child).events.some((e) => e.type === "answer"));
  // 等主人的时候再答一次：不开第二张卡
  assert.match(
    String(
      (await t.call(t.lead, "answer", { request_id: request, decision: "yes" }))
        .error,
    ),
    /already waiting for the owner/,
  );
  assert.equal(t.owner.list().length, 1);
  t.owner.answer(card.id, { kind: "permission", optionId: "once" });
  assert.deepEqual(await answering, { answered: request });
  assert.match(String(((await done) as Events).events[0]?.report), /"yes"/);
  t.sessions.shutdown();
});

test("主人不同意：下级拿到的是拒绝，上级被告知", async () => {
  const t = await tree({ leadMode: "read-only" });
  const { request } = await asking(t);
  const done = t.call(t.lead, "wait", { timeout_s: 5 });
  const answering = t.call(t.lead, "answer", {
    request_id: request,
    decision: "allow",
  });
  const card = await until(() => t.owner.list()[0]);
  t.owner.answer(card.id, { kind: "permission", optionId: "deny" });
  assert.deepEqual(await answering, {
    answered: request,
    decision: "deny",
    note: "The owner declined it.",
  });
  assert.match(String(((await done) as Events).events[0]?.report), /"no"/);
  t.sessions.shutdown();
});

test("上级自己答拒绝：不用过主人", async () => {
  const t = await tree({ leadMode: "read-only" });
  const { request } = await asking(t);
  const done = t.call(t.lead, "wait", { timeout_s: 5 });
  assert.deepEqual(
    await t.call(t.lead, "answer", { request_id: request, decision: "deny" }),
    { answered: request },
  );
  assert.match(String(((await done) as Events).events[0]?.report), /"no"/);
  assert.deepEqual(t.owner.list(), []);
  t.sessions.shutdown();
});

test("主人到点没答：放行不生效，请求还挂着，上级可以改答拒绝", async () => {
  const t = await tree({ leadMode: "read-only", confirmMs: 60 });
  const { child, request } = await asking(t);
  const r = await t.call(t.lead, "answer", {
    request_id: request,
    decision: "allow",
  });
  assert.match(String(r.error), /owner has not confirmed/);
  assert.ok(!t.sessions.get(child).events.some((e) => e.type === "answer"));
  const done = t.call(t.lead, "wait", { timeout_s: 5 });
  assert.deepEqual(
    await t.call(t.lead, "answer", { request_id: request, decision: "deny" }),
    { answered: request },
  );
  assert.match(String(((await done) as Events).events[0]?.report), /"no"/);
  t.sessions.shutdown();
});

test("等主人确认的时候下级被停了：主人那张卡收掉，上级被告知请求已经没了", async () => {
  const t = await tree({ leadMode: "read-only" });
  const { child, request } = await asking(t);
  const answering = t.call(t.lead, "answer", {
    request_id: request,
    decision: "allow",
  });
  const card = await until(() => t.owner.list()[0]);
  assert.ok(card);
  await t.call(t.lead, "stop", { id: child });
  assert.match(String((await answering).error), /No such pending request/);
  assert.deepEqual(t.owner.list(), []);
  t.sessions.shutdown();
});

test("中间一层的档不够：它的放行交给它的上级定，不直接到主人；上级的档够就生效", async () => {
  const t = await tree({ leadMode: "agent" });
  // 中间这一层用只读的角色：它的档不够替它的下级点头
  const mid = await t.start(t.lead, "TASK:hold g", "reviewer");
  await t.holding("g");
  assert.equal(t.sessions.access(mid), "ask");
  const { request } = await asking(t, mid);
  const up = t.call(t.lead, "wait", { timeout_s: 5 });
  const leafDone = t.call(mid, "wait", { timeout_s: 5 });
  const answering = t.call(mid, "answer", {
    request_id: request,
    decision: "allow",
  });
  const ev = ((await up) as Events).events[0];
  assert.equal(ev?.type, "needs_decision");
  assert.equal(ev?.from, mid);
  assert.equal(ev?.action, "[helper worker] rm b.txt");
  assert.deepEqual(t.owner.list(), []);
  await t.call(t.lead, "answer", {
    request_id: ev?.request_id,
    decision: "allow",
  });
  assert.deepEqual(await answering, { answered: request });
  assert.match(String(((await leafDone) as Events).events[0]?.report), /"yes"/);
  assert.deepEqual(t.owner.list(), []);
  t.agents.release("g");
  t.sessions.shutdown();
});

test("角色没写模式：主人给这家设的默认模式一样要压——默认「全都不问」、这个对话临时调成只读，派出去的下级也是只读", async () => {
  const t = await tree({
    leadMode: "read-only",
    defaults: { mode: "agent-full-access" },
  });
  // worker 这个角色没写模式
  const id = await t.start(t.lead, "TASK:hold cap");
  await t.holding("cap");
  assert.equal(t.sessions.raw(id)?.chosen.mode, "read-only");
  t.agents.release("cap");
  t.sessions.shutdown();
});

test("角色没写模式、主人给这家设的默认模式比上级低：照默认的来，不替它抬到上级那一档", async () => {
  const t = await tree({ leadMode: "agent", defaults: { mode: "read-only" } });
  const id = await t.start(t.lead, "TASK:hold cap3");
  await t.holding("cap3");
  assert.equal(t.sessions.raw(id)?.chosen.mode, "read-only");
  t.agents.release("cap3");
  t.sessions.shutdown();
});

test("角色和默认值都没写模式：上级不是最高档时，下级明写成上级那一档", async () => {
  const t = await tree({ leadMode: "read-only" });
  const id = await t.start(t.lead, "TASK:hold cap2");
  await t.holding("cap2");
  assert.equal(t.sessions.raw(id)?.chosen.mode, "read-only");
  t.agents.release("cap2");
  t.sessions.shutdown();
});

test("下级的权限模式不能比上级高：高了、认不出的压到上级那一档；本来就不高的不动；没写的明写成上级那一档", () => {
  const cap = (
    mode: string | undefined,
    lead: Parameters<typeof capChosen>[1],
    a = codex,
  ) =>
    capChosen(
      { model: "m", ...(mode === undefined ? {} : { mode }) },
      lead,
      a.access,
      a.modeFor,
    );
  // 只读档的上级建一个「全都不问」的角色派出去：压回只读
  assert.deepEqual(cap("agent-full-access", "ask"), {
    model: "m",
    mode: "read-only",
  });
  assert.deepEqual(cap("agent", "edit"), {
    model: "m",
    mode: "workspace-write",
  });
  // 认不出的模式不能当成最低一档放过去
  assert.deepEqual(cap("yolo", "auto"), { model: "m", mode: "agent" });
  // 不高于上级的不动
  assert.deepEqual(cap("read-only", "full"), { model: "m", mode: "read-only" });
  assert.deepEqual(cap("agent", "auto"), { model: "m", mode: "agent" });
  // 没写模式的：不知道它自己默认哪一档，上级不是最高档就明写成上级那一档；上级是最高档时不用写
  assert.deepEqual(cap(undefined, "ask"), { model: "m", mode: "read-only" });
  assert.deepEqual(cap(undefined, "edit"), {
    model: "m",
    mode: "workspace-write",
  });
  assert.deepEqual(cap(undefined, "full"), { model: "m" });
  // agy 没有「全都不问」的模式：上级是 full 时退到它有的最高一档
  assert.deepEqual(cap("nope", "full", agy), { model: "m", mode: "auto" });
  assert.deepEqual(cap("auto", "ask", agy), { model: "m", mode: "default" });
});
