import assert from "node:assert/strict";
import { test } from "node:test";
import type { JobView } from "../../../../server/src/contract/jobs.ts";
import {
  intIn,
  itemStatusKey,
  jobsOf,
  readJobDetail,
  shortDuration,
  sortJobs,
  stateKey,
  toneOf,
  verdictKey,
  waitingWords,
} from "./jobs-view.ts";

const job = (over: Partial<JobView>): JobView => ({
  id: "j",
  label: "l",
  manager: "m_1",
  projectId: "p",
  role: "r",
  agent: "codex",
  title: "t",
  life: "idle",
  turn: 1,
  session: "s",
  sessions: ["s"],
  createdAt: 0,
  updatedAt: 0,
  workedMs: 0,
  tier: "auto",
  asks: [],
  rated: false,
  ...over,
});

test("状态点：有没答的请求最显眼；在干、做完、要留意、出问题各一种", () => {
  assert.equal(
    toneOf(job({ life: "running", asks: [{ id: "r1", kind: "question", question: "q", options: [], at: 0 }] })),
    "wait",
  );
  assert.equal(toneOf(job({ life: "running" })), "work");
  assert.equal(toneOf(job({ life: "queued" })), "wait");
  assert.equal(toneOf(job({ outcome: "done" })), "ok");
  assert.equal(toneOf(job({ outcome: "no_report" })), "warn");
  assert.equal(toneOf(job({ outcome: "timed_out" })), "bad");
  assert.equal(toneOf(job({})), "idle");
  assert.equal(stateKey(job({ outcome: "done" })), "dispatch:jobs.outcome.done");
  assert.equal(stateKey(job({ life: "running", outcome: "done" })), "dispatch:jobs.life.running");
});

test("排序：要人答的、在干的、排队的、停着的、关了的", () => {
  const list = sortJobs([
    job({ id: "closed", life: "closed", updatedAt: 9 }),
    job({ id: "idle", updatedAt: 9 }),
    job({ id: "queued", life: "queued" }),
    job({ id: "run", life: "running" }),
    job({ id: "ask", life: "running", asks: [{ id: "r1", kind: "question", question: "q", options: [], at: 0 }] }),
  ]);
  assert.deepEqual(
    list.map((j) => j.id),
    ["ask", "run", "queued", "idle", "closed"],
  );
  assert.deepEqual(
    jobsOf(list, "m_1").map((j) => j.id),
    ["ask", "run", "queued", "idle"],
  );
  assert.equal(jobsOf(list, "m_2").length, 0);
});

test("时长和数字输入", () => {
  const t = (k: string, p?: Record<string, unknown>) => `${k.split(".").pop()}:${JSON.stringify(p)}`;
  assert.equal(shortDuration(40_000, t), 's:{"n":40}');
  assert.equal(shortDuration(3 * 60_000, t), 'm:{"n":3}');
  assert.equal(shortDuration(65 * 60_000, t), 'hm:{"h":1,"m":"05"}');
  assert.equal(intIn("8", 1, 64), 8);
  assert.equal(intIn("0", 1, 64), undefined);
  assert.equal(intIn("2.5", 1, 64), undefined);
  assert.equal(intIn("", 1, 64), undefined);
});

test("排队原因：服务端的英文短语换成词条，认不出的原样留着", () => {
  const t = (k: string, p?: Record<string, unknown>) =>
    `${k.split(".").pop()}|${p?.name ?? ""}|${p?.n ?? ""}|${p?.who ?? ""}`;
  assert.equal(waitingWords("slots (2 running)", t), "slots||2|2 running");
  assert.equal(waitingWords("agent:codex (6 running)", t), "agent|codex|6|6 running");
  assert.equal(waitingWords("lock:account:fg807 (held by a)", t), "lock|account:fg807||a");
  assert.equal(waitingWords("agent:agy unavailable (auth)", t), "down|agy||auth");
  assert.equal(waitingWords("something new", t), "something new");
});

test("活单详情：逐项检查，坏的那一项丢掉，整份不对也不抛", () => {
  const empty = { commits: [], uncommitted: 0, checks: [] };
  for (const bad of [null, undefined, 1, "x", [], { report: "x", checks: {}, scene: 3, result: [] }])
    assert.deepEqual(readJobDetail(bad), empty);
  const d = readJobDetail({
    report: { summary: "ok", items: [{ criterion: "a", status: "done" }, { status: "done" }, 7, { criterion: "b" }] },
    result: { observed: { commits: [{ sha: "abc", subject: "s" }, { subject: "no sha" }], uncommitted: ["x", "y"] } },
    checks: [{ name: "test", verdict: "pass", exit: 0 }, { verdict: "fail" }],
    scene: { reason: "killed", wasDoing: [{ cmd: "npm test" }, {}], processes: "nope" },
  });
  assert.deepEqual(d.report, {
    summary: "ok",
    items: [
      { criterion: "a", status: "done" },
      { criterion: "b", status: "" },
    ],
  });
  assert.deepEqual(d.commits, [{ sha: "abc", subject: "s" }]);
  assert.equal(d.uncommitted, 2);
  assert.deepEqual(d.checks, [{ name: "test", verdict: "pass" }]);
  assert.deepEqual(d.scene, { reason: "killed", wasDoing: ["npm test"], processes: [] });
});

test("验收项状态和判定：认识的给词条键，不认识的回 undefined（照原样显示）", () => {
  assert.equal(itemStatusKey("partial"), "dispatch:jobs.itemStatus.partial");
  assert.equal(itemStatusKey("weird"), undefined);
  assert.equal(verdictKey("pre_existing"), "dispatch:jobs.verdict.pre_existing");
  assert.equal(verdictKey("constructor"), undefined);
});
