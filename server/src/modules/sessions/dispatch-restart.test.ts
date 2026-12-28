import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Outbox } from "../../chat/dispatch/outbox.ts";
import { JsonFile } from "../../store/json-file.ts";
import { RoleService } from "../roles/service.ts";
import { DispatchService } from "./dispatch.ts";
import { tick, tree } from "./dispatch-harness.test.ts";
import { items, setup, until } from "./harness.test.ts";

/** app 重启、退出时派遣这一层的状态对不对得上（adr-026 2026-12-28 补记） */

/** 模拟 app 被杀掉再打开：存盘落下去、整个数据目录拷一份，在拷贝上重新装会话和派遣（旧的那套照旧留着） */
function reopen(t: { root: string }) {
  try {
    JsonFile.flushAll();
  } catch {
    // 别的测试留下的存盘目录没了：不影响这一份
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "chat-"));
  fs.cpSync(t.root, root, { recursive: true });
  let dispatch: DispatchService | undefined;
  const ctx = setup(root, { resume: true }, 60_000, undefined, (s) =>
    dispatch?.bridge(s),
  );
  const roles = new RoleService(
    new JsonFile(root, "roles.json"),
    new JsonFile(root, "calls.json"),
    ctx.events,
  );
  const file = new JsonFile(path.join(root, "dispatch"), "outbox.json");
  dispatch = new DispatchService({
    sessions: ctx.sessions,
    roles,
    file,
    wakeMs: 15,
  });
  /** 盘上还没投出去的通知 */
  const boxed = (to: string) => {
    file.flush();
    return new Outbox(file).pending(to);
  };
  return { ...ctx, dispatch, roles, boxed };
}

test("下级交给上级答的权限请求：重启后下级记录里那张卡记成失效，不是永远待答", async () => {
  const t = await tree();
  const id = await t.start(t.lead, "TASK:perm");
  await until(() => t.sessions.get(id).events.some((e) => e.type === "ask"));
  const before = items(t.sessions, id).find((i) => i.kind === "ask");
  assert.equal(before?.kind === "ask" ? before.state : "", "pending");
  const t2 = reopen(t);
  assert.equal(t2.sessions.raw(id)?.job, "failed", "它那一轮断了");
  const card = items(t2.sessions, id).find((i) => i.kind === "ask");
  assert.equal(card?.kind === "ask" ? card.state : "", "expired");
  t2.sessions.shutdown();
  t.sessions.shutdown();
});

test("目标的验收角色重启时正在看：直接记成失败并归档，不往主对话发「下级失败」多叫醒它一轮", async () => {
  const t = await tree();
  void t.dispatch.review(t.lead, "check it TASK:hold rv");
  const rv = await until(() =>
    t.sessions.all().find((s) => s.role === "~reviewer"),
  );
  await t.holding("rv");
  assert.equal(rv.parent, t.lead);
  const t2 = reopen(t);
  assert.equal(t2.sessions.raw(rv.id)?.job, "failed");
  await until(() => t2.sessions.raw(rv.id)?.archivedAt !== undefined);
  assert.deepEqual(t2.boxed(t.lead), [], "没有给主对话的通知");
  await tick(60);
  assert.equal(t2.agents.seen.prompts.length, 0, "主对话没有被叫醒");
  t2.sessions.shutdown();
  t.sessions.shutdown();
});

test("普通下级重启时正在干：照旧记成出错并告诉上级", async () => {
  const t = await tree();
  const id = await t.start(t.lead, "TASK:hold plain");
  await t.holding("plain");
  const t2 = reopen(t);
  assert.equal(t2.sessions.raw(id)?.job, "failed");
  assert.equal(t2.sessions.raw(id)?.archivedAt, undefined);
  const notes = t2.boxed(t.lead);
  assert.equal(notes.length, 1);
  assert.equal(notes[0]?.from, id);
  t2.sessions.shutdown();
  t.sessions.shutdown();
});

test("补记失效只动没着落的卡：答过的还是答过的，没有可补的回 0", async () => {
  const t = await tree();
  const ask = {
    kind: "permission" as const,
    title: "rm a.txt",
    options: [{ id: "yes", name: "Yes", kind: "allow_once" as const }],
  };
  const now = Date.now();
  t.sessions.note(t.lead, { t: now, type: "ask", id: "done", ask });
  t.sessions.note(t.lead, {
    t: now,
    type: "answer",
    id: "done",
    state: "answered",
    answer: { kind: "permission", optionId: "yes" },
  });
  t.sessions.note(t.lead, { t: now, type: "ask", id: "open", ask });
  assert.equal(t.sessions.expireAsks(t.lead), 1);
  const cards = items(t.sessions, t.lead).flatMap((i) =>
    i.kind === "ask" ? [[i.id, i.state]] : [],
  );
  assert.deepEqual(cards, [
    ["done", "answered"],
    ["open", "expired"],
  ]);
  assert.equal(t.sessions.expireAsks(t.lead), 0, "再来一遍没有可补的");
  assert.equal(t.sessions.expireAsks("no-such-session"), 0);
  t.sessions.shutdown();
});

test("退出时下级正在干：关掉它那一轮不算它交了活——不标成被停、不通知上级、不把上级叫醒再跑一轮，留给下次启动收", async () => {
  const t = await tree();
  const id = await t.start(t.lead, "TASK:hold bye");
  await t.holding("bye");
  const prompts = t.agents.seen.prompts.length;
  // 照装配的退出顺序：先告诉派遣要退出了，再关每个对话
  t.dispatch.shutdown();
  t.sessions.shutdown();
  await tick(120);
  assert.equal(t.sessions.raw(id)?.job, "working");
  assert.deepEqual(t.boxed(t.lead), []);
  assert.equal(t.agents.seen.prompts.length, prompts);
  // 下次启动：按「重启打断」收
  const t2 = reopen(t);
  assert.equal(t2.sessions.raw(id)?.job, "failed");
  assert.match(
    String(t2.boxed(t.lead)[0]?.body.report),
    /Deskmate was restarted/,
  );
  t2.sessions.shutdown();
});

test("退出时验收角色正在看：不当成「请不来」把回话交出去（目标会因此跳过验收直接算过）", async () => {
  const t = await tree();
  const reviewing = t.dispatch.review(t.lead, "check it TASK:hold rv2");
  await t.holding("rv2");
  t.dispatch.shutdown();
  t.sessions.shutdown();
  const got = await Promise.race([
    reviewing.then((said) => `returned ${String(said)}`),
    tick(150).then(() => "still waiting"),
  ]);
  assert.equal(got, "still waiting");
});
