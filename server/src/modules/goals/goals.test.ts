import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { type Goal, spinning, unmet } from "../../contract/chat/goal.ts";
import { JsonFile } from "../../store/json-file.ts";
import { tick, tree } from "../sessions/dispatch-harness.test.ts";
import { until } from "../sessions/harness.test.ts";
import { fingerprint, runCheck } from "./probe.ts";
import { readVerdicts, reviewPrompt } from "./review.ts";
import type { GoalService } from "./service.ts";
import { createGoals } from "./wire.ts";

/**
 * 主对话的目标（adr-026 §3.14、§3.15）：假 agent 当主 agent（续跑的那一轮它什么都不做就结束），
 * 跑检查和取指纹换成测试给的，看 Deskmate 什么时候续跑、什么时候停。
 */

async function goalTree(o: {
  /** 每次跑检查回什么（按次数） */
  run?: (n: number, command: string) => boolean;
  /** 每次取指纹回什么（按次数） */
  print?: (n: number) => string;
  stallAfter?: number;
  maxRework?: number;
  /** 验收角色每次回什么（按次数）；不给就没有第三道 */
  review?: (n: number, prompt: string) => string | undefined;
}) {
  let goals: GoalService | undefined;
  const t = await tree({ idle: (id, stop) => void goals?.idle(id, stop) });
  const ran: string[] = [];
  /** 检查和指纹各是在哪个目录跑的 */
  const ranIn: string[] = [];
  let prints = 0;
  const reviews: string[] = [];
  goals = createGoals({
    file: new JsonFile(t.root, "goals.json"),
    events: t.events,
    sessions: () => t.sessions,
    projects: () => t.projects,
    run: async (cwd, command) => {
      ran.push(command);
      ranIn.push(cwd);
      const ok = o.run?.(ran.length, command) ?? false;
      return { ok, tail: ok ? "all good" : "2 tests failed" };
    },
    fingerprint: async (cwd) => {
      ranIn.push(cwd);
      return o.print?.(++prints) ?? `p${++prints}`;
    },
    ...(o.review
      ? {
          review: async (_s: string, prompt: string) => {
            reviews.push(prompt);
            return o.review?.(reviews.length, prompt);
          },
        }
      : {}),
  });
  const g = goals;
  if (o.maxRework !== undefined)
    (g as unknown as { d: { maxRework: number } }).d.maxRework = o.maxRework;
  if (o.stallAfter)
    (g as unknown as { d: { stallAfter: number } }).d.stallAfter = o.stallAfter;
  /** 主人说一句话，主对话跑一轮 */
  const say = (text = "hello") => t.sessions.send(t.lead, text);
  const status = (want: Goal["status"]) =>
    until(() => (g.get(t.lead)?.status === want ? true : undefined));
  /** Deskmate 自动发给主对话的续跑、收尾的话 */
  const pushed = () =>
    t.told(t.lead).flatMap((e) => (e.type === "notice" ? [e.text] : []));
  return { ...t, goals: g, ran, ranIn, reviews, say, status, pushed };
}

test("设目标：只能设给主对话，完成标准按顺序编号；主对话一直有两个目标工具（没目标时调用得到明确的提示），子对话没有", async () => {
  const t = await goalTree({});
  assert.deepEqual(
    t.goals.tools(t.lead).map((x) => x.name),
    ["goal__get", "goal__claim"],
  );
  assert.equal(t.goals.call(t.lead, "goal__get", {})?.isError, true);
  assert.match(
    t.goals.call(t.lead, "goal__claim", { evidence: {} })?.text ?? "",
    /no active goal/,
  );
  const child = await t.start(t.lead, "TASK:hold g");
  assert.throws(() => t.goals.save({ session: child, objective: "x" }));
  assert.throws(() => t.goals.save({ session: t.lead, objective: "  " }));
  const g = t.goals.save({
    session: t.lead,
    objective: "make the tests pass",
    criteria: [
      { text: "unit tests pass", command: "make test" },
      "docs are updated",
      "",
    ],
    maxTurns: 5,
  });
  assert.deepEqual(
    g.criteria.map((c) => [c.id, c.text, c.command]),
    [
      ["c1", "unit tests pass", "make test"],
      ["c2", "docs are updated", undefined],
    ],
  );
  assert.equal(g.status, "active");
  assert.deepEqual(
    t.goals.tools(t.lead).map((x) => x.name),
    ["goal__get", "goal__claim"],
  );
  assert.deepEqual(t.goals.tools(child), []);
  t.sessions.shutdown();
});

test("没达成就接着发下一轮：检查由 Deskmate 自己跑，话里写明哪条没过和检查的输出；过了就等主人说了算", async () => {
  // 前两次检查不过，第三次过
  const t = await goalTree({ run: (n) => n >= 3 });
  t.goals.save({
    session: t.lead,
    objective: "make the tests pass",
    criteria: [{ text: "unit tests pass", command: "make test" }],
  });
  t.say();
  await t.status("claimed");
  assert.deepEqual(t.ran, ["make test", "make test", "make test"]);
  const pushed = t.pushed();
  assert.equal(pushed.length, 2);
  assert.match(pushed[0] ?? "", /^\[Deskmate notice #/);
  assert.match(pushed[0] ?? "", /make the tests pass/);
  assert.match(
    pushed[0] ?? "",
    /\[c1\] unit tests pass .*NOT MET \(check failed/,
  );
  assert.match(pushed[0] ?? "", /2 tests failed/);
  assert.match(pushed[0] ?? "", /continuation turn 1/);
  assert.match(pushed[1] ?? "", /continuation turn 2/);
  assert.equal(t.goals.get(t.lead)?.turns, 2);
  // 达成了不再续跑；主人认可才算达成
  await tick();
  assert.equal(t.pushed().length, 2);
  assert.equal(t.goals.act(t.lead, "accept")?.status, "achieved");
  t.sessions.shutdown();
});

test("没有命令的那几条要 agent 逐条举证：没举证的算没过，举了证下一次检查才算过", async () => {
  const t = await goalTree({});
  t.goals.save({
    session: t.lead,
    objective: "write the report",
    criteria: ["report exists", "numbers are sourced"],
    maxTurns: 1,
  });
  t.say();
  await until(() => (t.pushed().length >= 1 ? true : undefined));
  assert.match(t.pushed()[0] ?? "", /NOT MET \(no evidence yet\)/);
  await t.status("exhausted");
  // 只举了一条：记下来，另一条还缺
  t.goals.act(t.lead, "resume");
  const claimed = t.goals.call(t.lead, "goal__claim", {
    evidence: { c1: "docs/report.md", zz: "ignored" },
  });
  assert.deepEqual(JSON.parse(claimed?.text ?? "{}").missing_evidence, ["c2"]);
  // 只有空白的不算举证
  const blank = t.goals.call(t.lead, "goal__claim", {
    evidence: { c1: "docs/report.md", c2: "   " },
  });
  assert.deepEqual(JSON.parse(blank?.text ?? "{}").missing_evidence, ["c2"]);
  assert.deepEqual(
    unmet(t.goals.get(t.lead) as Goal).map((c) => c.id),
    ["c2"],
  );
  t.goals.call(t.lead, "goal__claim", {
    evidence: { c1: "docs/report.md", c2: "see footnotes" },
  });
  t.say();
  await t.status("claimed");
  const seen = JSON.parse(t.goals.call(t.lead, "goal__get", {})?.text ?? "{}");
  assert.deepEqual(
    seen.criteria.map((c: { met: boolean }) => c.met),
    [true, true],
  );
  t.sessions.shutdown();
});

test("一轮一轮没进展：连续几次检查工作区都没变就停下，不再续跑", async () => {
  const t = await goalTree({ print: () => "same" });
  t.goals.save({
    session: t.lead,
    objective: "fix it",
    criteria: [{ text: "passes", command: "make test" }],
  });
  t.say();
  await t.status("blocked");
  assert.equal(t.goals.get(t.lead)?.reason, "goal.stalled");
  // 第三次检查认出来：之前续跑了两轮
  assert.equal(t.ran.length, 3);
  assert.equal(t.pushed().length, 2);
  await tick();
  assert.equal(t.pushed().length, 2);
  // 主人让它继续：重新开始算
  assert.deepEqual(t.goals.act(t.lead, "resume")?.prints, []);
  t.sessions.shutdown();
});

test("改过来又改回去：工作区回到以前出现过的样子就停下", async () => {
  const t = await goalTree({ print: (n) => ["a", "b", "a"][n - 1] ?? "z" });
  t.goals.save({
    session: t.lead,
    objective: "fix it",
    criteria: [{ text: "passes", command: "make test" }],
  });
  t.say();
  await t.status("blocked");
  assert.equal(t.goals.get(t.lead)?.reason, "goal.oscillating");
  assert.equal(t.pushed().length, 2);
  t.sessions.shutdown();
});

test("预算用完：只再发一轮收尾，然后停", async () => {
  const t = await goalTree({});
  t.goals.save({
    session: t.lead,
    objective: "fix it",
    criteria: [{ text: "passes", command: "make test" }],
    maxTurns: 1,
  });
  t.say();
  await t.status("exhausted");
  await until(() => (t.pushed().length === 2 ? true : undefined));
  assert.match(t.pushed()[0] ?? "", /continuation turn 1 of at most 1/);
  assert.match(t.pushed()[1] ?? "", /budget for the owner's goal is used up/);
  assert.match(t.pushed()[1] ?? "", /Wrap up in this turn/);
  await tick();
  assert.equal(t.pushed().length, 2);
  assert.equal(t.ran.length, 2);
  t.sessions.shutdown();
});

test("主人点了停止、暂停了目标：不续跑；打回带着主人的话接着干并清掉举证；清掉目标就没有了", async () => {
  const t = await goalTree({});
  t.goals.save({
    session: t.lead,
    objective: "fix it",
    criteria: ["done"],
  });
  // 这一轮是被停下的：不检查、不续跑
  await t.goals.idle(t.lead, "cancelled");
  assert.deepEqual(t.pushed(), []);
  t.goals.act(t.lead, "pause");
  t.say();
  await until(() => (t.sessions.busy(t.lead) ? undefined : true));
  await tick();
  assert.deepEqual(t.pushed(), []);
  // 继续：真的发出一轮，不是只把状态改回「进行中」
  t.goals.act(t.lead, "resume");
  await until(() => (t.pushed().length >= 1 ? true : undefined));
  assert.equal(t.goals.get(t.lead)?.turns, 1);
  // 打回：举证清掉，带着主人的话发下一轮。这时上一轮可能还在跑：话先记着，等它结束后的续跑带上，不丢
  t.goals.call(t.lead, "goal__claim", { evidence: { c1: "trust me" } });
  const back = t.goals.act(t.lead, "reject", "the report is missing section 3");
  assert.deepEqual(back?.evidence, {});
  await until(() =>
    t.pushed().some((p) => /the report is missing section 3/.test(p))
      ? true
      : undefined,
  );
  assert.equal(t.goals.get(t.lead)?.pendingNote, undefined, "发出去了就清掉");
  assert.equal(t.goals.act(t.lead, "clear"), undefined);
  assert.equal(t.goals.get(t.lead), undefined);
  t.sessions.shutdown();
});

test("这一轮是 agent 出错收场的：不检查、不续跑，目标停下并说是 agent 出错；主人点继续照常发", async () => {
  const t = await goalTree({});
  t.goals.save({
    session: t.lead,
    objective: "fix it",
    criteria: ["done"],
  });
  try {
    await t.goals.idle(t.lead, "error");
    assert.deepEqual(t.pushed(), [], "没有再发一轮");
    const g = t.goals.get(t.lead);
    assert.deepEqual([g?.status, g?.reason], ["blocked", "goal.agentError"]);
    // 修好了，主人点继续：真的发出一轮
    t.goals.act(t.lead, "resume");
    await until(() => (t.pushed().length >= 1 ? true : undefined));
    assert.equal(t.goals.get(t.lead)?.status, "active");
  } finally {
    // 收干净：目标清掉、进程关掉，不然续跑一直转下去，这份测试退不出来（断言没过时也一样）
    t.goals.act(t.lead, "clear");
    t.sessions.shutdown();
  }
});

test("名下还有下级在干：主对话这一轮结束不检查目标，等下级交活、它再结束一轮才检查", async () => {
  const t = await goalTree({ run: () => true });
  t.goals.save({
    session: t.lead,
    objective: "fix it",
    criteria: [{ text: "passes", command: "make test" }],
  });
  await t.start(t.lead, "TASK:hold k");
  await t.holding("k");
  t.say();
  await until(() => (t.sessions.busy(t.lead) ? undefined : true));
  await tick();
  assert.deepEqual(t.ran, []);
  t.agents.release("k");
  await t.status("claimed");
  assert.deepEqual(t.ran, ["make test"]);
  t.sessions.shutdown();
});

test("空转的认定：连续几次一样是没进展，回到更早的样子是改回去了，一直在变的不算", () => {
  assert.equal(spinning(["a", "a", "a"], 3), "stalled");
  assert.equal(spinning(["a", "a"], 3), undefined);
  assert.equal(spinning(["x", "a", "a", "a"], 3), "stalled");
  assert.equal(spinning(["a", "b", "a"], 3), "oscillating");
  assert.equal(spinning(["a", "b", "c", "a"], 3), "oscillating");
  assert.equal(spinning(["a", "b", "c"], 3), undefined);
  assert.equal(spinning(["a", "b", "b"], 3), undefined);
  assert.equal(spinning([], 3), undefined);
  // 回到以前的样子之后又原地待了一次：这一次不再报「改回去了」（上一次已经报过），也还没到「没进展」
  assert.equal(spinning(["a", "x", "a", "a"], 3), undefined);
  // 有命令的条目还没跑过检查：算没过，不能当成过了
  const fresh: Goal = {
    session: "s",
    objective: "o",
    criteria: [{ id: "c1", text: "passes", command: "make test" }],
    status: "active",
    turns: 0,
    startedAt: 0,
    updatedAt: 0,
    checks: [],
    evidence: {},
    prints: [],
    rejections: {},
  };
  assert.deepEqual(
    unmet(fresh).map((c) => c.id),
    ["c1"],
  );
});

test("跑检查和取指纹（真的）：退出码决定过没过、超时算没过；工作区内容变了指纹才变", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "goal-probe-"));
  execSync(
    "git init -q && git -c user.email=a@b -c user.name=t commit -q --allow-empty -m init",
    { cwd: dir },
  );
  assert.deepEqual(await runCheck(dir, "echo hi && exit 0"), {
    ok: true,
    tail: "hi",
  });
  const bad = await runCheck(dir, "echo oops >&2; exit 3");
  assert.equal(bad.ok, false);
  assert.equal(bad.tail, "oops");
  const slow = await runCheck(dir, "sleep 5", process.env, 100);
  assert.equal(slow.ok, false);
  assert.match(slow.tail, /timed out/);
  const one = await fingerprint(dir);
  assert.equal(await fingerprint(dir), one);
  fs.writeFileSync(path.join(dir, "a.txt"), "1\n");
  const two = await fingerprint(dir);
  assert.notEqual(two, one);
  execSync("git add a.txt", { cwd: dir });
  fs.writeFileSync(path.join(dir, "a.txt"), "2\n");
  const three = await fingerprint(dir);
  assert.notEqual(three, two);
  // 文件清单没变、只有内容变了：指纹也要变
  fs.writeFileSync(path.join(dir, "a.txt"), "3\n");
  assert.notEqual(await fingerprint(dir), three);
  // 还没进 git 的新文件：只改内容也要变（从零新建功能的任务一直在改这种文件）；改回去指纹也回去
  fs.writeFileSync(path.join(dir, "new.txt"), "draft 1\n");
  const four = await fingerprint(dir);
  fs.writeFileSync(path.join(dir, "new.txt"), "draft 2\n");
  assert.notEqual(await fingerprint(dir), four);
  fs.writeFileSync(path.join(dir, "new.txt"), "draft 1\n");
  assert.equal(await fingerprint(dir), four);
});

const verdicts = (...v: [string, boolean | null, string][]) =>
  `checked.\n${JSON.stringify({ verdicts: v.map(([id, pass, reason]) => ({ id, pass, reason })) })}`;

test("第三道：前两道过了才请验收角色；判了不过的理由原样发回去接着干，再验过了才等主人", async () => {
  const t = await goalTree({
    run: (n) => n > 1,
    review: (n) =>
      n === 1
        ? verdicts(["c1", true, "ok"], ["c2", false, "no sources cited"])
        : verdicts(["c1", true, "ok"], ["c2", true, "footnotes added"]),
  });
  t.goals.save({
    session: t.lead,
    objective: "write the report",
    criteria: [{ text: "builds", command: "make" }, "numbers are sourced"],
  });
  t.goals.call(t.lead, "goal__claim", { evidence: { c2: "see footnotes" } });
  t.say();
  // 第一次检查命令没过：不请验收角色
  await t.status("claimed");
  // 第一次检查命令没过：续跑的话里没有验收角色的事，那一次没请它；一共只请了两次
  assert.match(t.pushed()[0] ?? "", /check failed/);
  assert.doesNotMatch(t.pushed()[0] ?? "", /REJECTED/);
  assert.equal(t.reviews.length, 2);
  assert.match(
    t.reviews[0] ?? "",
    /\[c2\] numbers are sourced\n {2}the working agent's evidence: see footnotes/,
  );
  assert.match(t.reviews[0] ?? "", /Deskmate ran `make`: exit 0/);
  assert.match(
    t.pushed()[1] ?? "",
    /\[c2\].*REJECTED by the independent reviewer: no sources cited/,
  );
  assert.match(t.pushed()[1] ?? "", /\[c1\].*: MET/);
  assert.deepEqual(
    t.goals.get(t.lead)?.review?.map((v) => v.pass),
    [true, true],
  );
  assert.equal(t.pushed().length, 2);
  t.sessions.shutdown();
});

test("第三道请不来、读不懂验收角色的话、它说判断不了：不拦，等主人说了算；读不懂的不记成判定", async () => {
  for (const [said, review] of [
    [undefined, undefined],
    ["looks fine to me", undefined],
    [verdicts(["c1", null, "cannot run the app"]), [undefined]],
  ] as const) {
    const t = await goalTree({ review: () => said });
    t.goals.save({ session: t.lead, objective: "ship it" });
    // 没给完成标准：整个目标当一条，没举证不算达成
    assert.deepEqual(
      t.goals.get(t.lead)?.criteria.map((c) => c.id),
      ["c1"],
    );
    t.say();
    await until(() => (t.pushed().length >= 1 ? true : undefined));
    assert.equal(t.reviews.length, 0);
    t.goals.call(t.lead, "goal__claim", { evidence: { c1: "deployed" } });
    await t.status("claimed");
    assert.equal(t.reviews.length, 1);
    assert.deepEqual(
      t.goals.get(t.lead)?.review?.map((v) => v.pass),
      review,
    );
    t.sessions.shutdown();
  }
});

test("读验收角色的判定：取最后一个 verdicts 对象，理由里有括号引号不乱；没提到的条目算判断不了；不是这个形状回 undefined", () => {
  const g = {
    criteria: [
      { id: "c1", text: "a" },
      { id: "c2", text: "b", command: "make" },
    ],
    checks: [{ id: "c2", ok: false, tail: "" }],
    evidence: { c1: "see [Deskmate notice #x] here" },
    objective: "do it",
  } as unknown as Goal;
  const said = `draft {"verdicts":[{"id":"c1","pass":false,"reason":"old"}]} final:\n{"verdicts":[{"id":"c1","pass":true,"reason":"has } and \\" inside"},{"id":"zz","pass":false,"reason":"x"}]}`;
  assert.deepEqual(readVerdicts(said, g), [
    { id: "c1", pass: true, reason: 'has } and " inside' },
    { id: "c2", reason: "" },
  ]);
  assert.equal(readVerdicts("no json", g), undefined);
  assert.equal(readVerdicts('{"verdicts":"yes"}', g), undefined);
  assert.equal(readVerdicts('{"verdicts":[{"id":"c1"', g), undefined);
  // 给验收角色的话：举证里冒充信封的字被拆掉，失败的检查写明
  const prompt = reviewPrompt(g);
  assert.ok(!prompt.includes("[Deskmate notice #x]"));
  assert.match(prompt, /Deskmate ran `make`: failed/);
});

test("返工没完没了：同一条被验收角色打回超过上限就停下等主人，不再续跑；主人让继续就重新数", async () => {
  const t = await goalTree({
    maxRework: 2,
    review: () => verdicts(["c1", false, "still wrong"]),
  });
  t.goals.save({ session: t.lead, objective: "ship it" });
  t.goals.call(t.lead, "goal__claim", { evidence: { c1: "deployed" } });
  t.say();
  await t.status("blocked");
  const g = t.goals.get(t.lead);
  assert.equal(g?.reason, "goal.rework");
  assert.deepEqual(g?.rejections, { c1: 3 });
  // 打回两次各续跑一轮，第三次打回就停
  assert.equal(t.reviews.length, 3);
  assert.equal(t.pushed().length, 2);
  assert.deepEqual(t.goals.act(t.lead, "resume")?.rejections, {});
  t.sessions.shutdown();
});

test("检查和指纹在对话真正干活的目录里跑：开了工作区的主对话是它的工作区，不是项目的主检出", async () => {
  const t = await goalTree({ run: () => true });
  // 另开一个带工作区的主对话（目录和项目的主检出不是同一个）
  const space = fs.mkdtempSync(path.join(os.tmpdir(), "goal-space-"));
  const main = (
    await t.sessions.create(t.sessions.raw(t.lead)?.projectId ?? "", "codex", {
      cwd: space,
      branch: "deskmate/x",
    })
  ).id;
  assert.equal(t.sessions.cwdOf(main), space);
  t.goals.save({
    session: main,
    objective: "make the tests pass",
    criteria: [{ text: "unit tests pass", command: "make test" }],
  });
  t.sessions.send(main, "go");
  await until(() =>
    t.goals.get(main)?.status === "claimed" ? true : undefined,
  );
  assert.ok(t.ranIn.length > 0);
  assert.ok(
    t.ranIn.every((dir) => dir === space),
    `都该在工作区里跑：${t.ranIn.join(", ")}`,
  );
  t.sessions.shutdown();
});
