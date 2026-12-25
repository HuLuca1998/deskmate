import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { ApiError, ERRORS } from "../contract/api/errors.ts";
import type { ChatFacts } from "../contract/chat/facts.ts";
import { testCore } from "../testing/core.ts";

/** 视图看对话里发生的事（插件接口 3.2，adr-037 §7）：真 core、假 agent、自查用的会话插件 */

const FIXTURE = path.join(
  import.meta.dirname,
  "..",
  "testing",
  "fixture-plugin",
);

const until = async (ok: () => boolean, ms = 4000) => {
  for (let t = 0; t < ms && !ok(); t += 20) await delay(20);
  return ok();
};

async function setup() {
  const core = await testCore({
    git: {
      clone: async (source: string, _ref: string | undefined, dest: string) => {
        fs.cpSync(source, dest, { recursive: true });
        return "0".repeat(40);
      },
    },
  });
  const staged = (await core.services.plugins.inspect(FIXTURE, undefined)) as {
    token: string;
  };
  await core.services.plugins.install(staged.token);
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), "facts-proj-"));
  const project = await core.services.chat.projects.add(proj);
  assert.ok(project);
  const { sessions } = core.services.chat;
  const { id: session } = await sessions.create(project.id, "codex");
  const page = (method: string, params: unknown, frame = "f1") =>
    core.services.pluginHost.page("bench", method, params, frame);
  return {
    core,
    sessions,
    session,
    page,
    facts: (more = {}) =>
      page("chat.facts", { session, ...more }) as Promise<ChatFacts>,
    async dispose() {
      await core.dispose();
      fs.rmSync(proj, { recursive: true, force: true });
    },
  };
}

test("先给整份，带着 cursor 再来只给新增的；编号对不上就整份重来", async () => {
  const s = await setup();
  try {
    await s.sessions.send(s.session, "你好");
    assert.ok(
      await until(() =>
        s.sessions.get(s.session).events.some((e) => e.type === "turnEnd"),
      ),
    );
    const all = await s.facts();
    assert.equal(all.full, true);
    assert.deepEqual(
      all.lanes.map((l) => [l.session, l.parent, l.job]),
      [[s.session, undefined, undefined]],
    );
    const kinds = all.facts.map((f) => f.kind);
    assert.ok(kinds.includes("said") && kinds.includes("stopped"));
    const { epoch, cursor } = all;
    const same = await s.facts({ epoch, cursor });
    assert.equal(same.full, false);
    assert.deepEqual(same.facts, []);
    await s.sessions.send(s.session, "再来");
    assert.ok(
      await until(
        () =>
          s.sessions.get(s.session).events.filter((e) => e.type === "turnEnd")
            .length === 2,
      ),
    );
    const more = await s.facts({ epoch, cursor });
    assert.equal(more.full, false);
    const said = more.facts.filter((f) => f.kind === "said");
    assert.deepEqual(
      said.map((f) => f.kind === "said" && f.title),
      ["再来"],
    );
    assert.equal((await s.facts({ epoch: "旧的", cursor })).full, true);
  } finally {
    await s.dispose();
  }
});

test("订了对话：有新事只推给订的页面，不起插件进程；页面关了就停", async () => {
  const s = await setup();
  const got: Record<string, unknown>[] = [];
  const off = s.core.events.subscribe((e) => {
    if (e.type === "plugins.event")
      got.push(e.payload as Record<string, unknown>);
  });
  const chat = () => got.filter((g) => g.topic === "deskmate.chat");
  try {
    await s.page("chat.watch", { session: s.session });
    await s.sessions.send(s.session, "你好");
    assert.ok(await until(() => chat().length > 0));
    assert.equal(chat()[0]?.to, "f1");
    assert.equal(s.core.services.pluginHost.isRunning("bench"), false);
    await delay(700);
    s.core.services.pluginHost.presenceFrom("bench", "f1", true);
    s.core.services.pluginHost.presenceFrom("bench", "f1", null);
    const before = chat().length;
    await s.sessions.send(s.session, "再来");
    await delay(800);
    assert.equal(chat().length, before);
  } finally {
    off();
    await s.dispose();
  }
});

test("参数不对、对话不在都拒绝；滚到一处、放进输入框只查参数原样回", async () => {
  const s = await setup();
  const refuses = (p: Promise<unknown>, code: number) =>
    assert.rejects(p, (e) => e instanceof ApiError && e.def.code === code);
  try {
    await refuses(
      s.page("chat.facts", { session: "nope" }),
      ERRORS.chatSessionNotFound.code,
    );
    await refuses(s.page("chat.facts", {}), ERRORS.invalid.code);
    await refuses(
      s.page("chat.reveal", { session: s.session, t: "1" }),
      ERRORS.invalid.code,
    );
    await refuses(
      s.page("chat.draft", { session: s.session, text: "" }),
      ERRORS.invalid.code,
    );
    assert.deepEqual(
      await s.page("chat.reveal", { session: s.session, t: 1, id: "a" }),
      { session: s.session, t: 1, id: "a" },
    );
    assert.deepEqual(
      await s.page("chat.draft", { session: s.session, text: "好" }),
      { session: s.session, text: "好" },
    );
  } finally {
    await s.dispose();
  }
});

test("删对话：跑 chatDeleted 的命令，收到删掉的是哪个", async () => {
  const s = await setup();
  try {
    s.sessions.delete(s.session);
    const read = () => s.core.services.pluginState.data("bench").forgot;
    assert.ok(await until(() => read() !== undefined));
    assert.deepEqual(read(), { sessions: [s.session] });
  } finally {
    await s.dispose();
  }
});
