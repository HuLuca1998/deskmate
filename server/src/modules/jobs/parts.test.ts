import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { DEFAULT_JOB_SETTINGS, EVENT_LINE_MAX } from "../../contract/jobs.ts";
import { forbidden } from "./activity.ts";
import { accept, wrap } from "./checks.ts";
import { classify } from "./health.ts";
import type { Job } from "./model.ts";
import { conflicts, parseRule } from "./rules.ts";
import { Scheduler } from "./sched.ts";
import { checkRefs } from "./sys.ts";
import { askLine, envelope, jobRules, line } from "./text.ts";

/** 活单里不碰会话的几样（adr-036）：调度、规则模板、验收、认错、给管理者的一行 */

const job = (over: Partial<Job> = {}): Job => ({
  id: "j_1",
  label: "a",
  manager: "m_1",
  projectId: "p",
  role: "worker",
  agent: "codex",
  title: "t",
  task: "do it",
  perms: {
    tier: "auto",
    write: ["."],
    network: true,
    browser: false,
    commit: "agent",
    push: false,
    denyCommands: [],
  },
  limits: { softS: 60, graceS: 10, minWorkS: 0 },
  cleanup: [],
  ruleSets: [],
  priority: 0,
  sessions: ["s1"],
  life: "idle",
  turn: 0,
  createdAt: 0,
  updatedAt: 0,
  workedMs: 0,
  asks: [],
  leases: [],
  violations: [],
  tells: 0,
  autoLeft: 0,
  nudges: 0,
  services: [],
  ...over,
});

test("调度：总数、每家、池、锁、编号，拿不齐一样都不占并说在等什么", () => {
  const jobs: Job[] = [];
  let load = { load1: 0, cores: 8, freePct: 50 };
  const s = new Scheduler({
    jobs: () => jobs,
    settings: () => ({
      ...DEFAULT_JOB_SETTINGS,
      total: 2,
      perAgent: { codex: 1, agy: 2 },
      pools: [
        { name: "browser", kind: "count", capacity: 2 },
        { name: "testdb", kind: "numbered", values: ["11", "12"] },
      ],
    }),
    load: () => load,
  });
  const a = job({
    id: "a",
    label: "a",
    life: "running",
    leases: [
      { kind: "lock", name: "acct:1", when: "turn" },
      { kind: "pool", name: "browser", units: 2, when: "turn" },
      { kind: "numbered", name: "testdb", value: "11", when: "turn" },
    ],
  });
  jobs.push(a);
  const b = job({
    id: "b",
    label: "b",
    resources: {
      pools: [{ pool: "browser", units: 1 }],
      locks: ["acct:1"],
      numbered: ["testdb"],
      when: "turn",
    },
  });
  jobs.push(b);
  const g = s.grant(b);
  assert.equal(g.ok, false);
  const waiting = g.ok ? [] : g.waiting;
  assert.ok(waiting.some((w) => w.startsWith("agent:codex")));
  assert.ok(waiting.some((w) => w.startsWith("pool:browser")));
  assert.ok(waiting.some((w) => w.includes("held by a")));
  assert.equal(b.leases.length, 0, "拿不齐一样都不占");
  // 换一家、放掉 a 的池和锁：编号拿到没人用的那个
  b.agent = "agy";
  a.leases = a.leases.filter((l) => l.kind === "numbered");
  const g2 = s.grant(b);
  assert.ok(g2.ok);
  assert.deepEqual(g2.ok ? g2.leases.map((l) => l.value ?? l.name) : [], [
    "browser",
    "acct:1",
    "12",
  ]);
  // 负载高：先不放
  load = { load1: 40, cores: 8, freePct: 50 };
  const g3 = s.grant(job({ id: "c", agent: "agy" }));
  assert.ok(!g3.ok && g3.waiting.some((w) => w.startsWith("load")));
  assert.equal(
    s.unknownPool({
      pools: [{ pool: "nope", units: 1 }],
      locks: [],
      numbered: [],
      when: "turn",
    }),
    "nope",
  );
  a.leases.push({ kind: "lock", name: "acct:9", when: "turn" });
  assert.ok("busy" in s.take(b, { lock: "acct:9" }), "别人拿着的锁拿不到");
  assert.ok("lease" in s.take(b, { lock: "acct:2" }));
});

test("规则模板：读声明，和权限字段、和别的模板对不上都列出来", () => {
  const r = parseRule(
    "offline",
    "---\ntitle: 离线开发\nrequires: network=false, browser=false\n---\n只跑相关包",
  );
  assert.equal(r.title, "离线开发");
  assert.equal(r.body, "只跑相关包");
  const perms = job().perms;
  const c = conflicts(perms, [r]);
  assert.equal(c.length, 1);
  assert.match(c[0] ?? "", /network=false/);
  const ui = parseRule("ui", "---\nrequires: browser=true\n---\n");
  assert.ok(
    conflicts({ ...perms, network: false, browser: true }, [r, ui]).some((x) =>
      /disagree on browser/.test(x),
    ),
  );
  assert.equal(conflicts({ ...perms, network: false }, [r]).length, 0);
});

test("验收：退出码说了算；基线上也失败的是既有失败，基线过的是回归；清单和证据也查", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acc-"));
  fs.writeFileSync(path.join(dir, "ok.txt"), "x");
  const j = job({
    acceptance: {
      checks: [
        { name: "unit", cmd: "fail", baseline: false, timeoutS: 5 },
        { name: "ok", cmd: "pass", baseline: false, timeoutS: 5 },
      ],
      items: ["T1", "T2"],
      requireCommit: true,
      autoContinue: 0,
    },
  });
  const v = await accept({
    job: j,
    dir,
    repo: dir,
    report: {
      at: 0,
      turn: 1,
      summary: "",
      items: [
        { criterion: "T1 thing", status: "done", evidence: "missing.txt" },
      ],
      unfinished: [],
      decisions: [],
      forLead: [],
    },
    uncommitted: 2,
    runners: [],
    run: async (_d, cmd) => ({
      exit: cmd === "pass" ? 0 : 1,
      tail: "boom",
      ms: 10,
    }),
  });
  assert.deepEqual(
    v.checks.map((c) => c.verdict),
    ["fail", "pass"],
  );
  assert.equal(v.failures.length, 4, JSON.stringify(v.failures));
  assert.ok(
    v.failures.some((f) =>
      /T1: marked done but its evidence \(missing.txt\) does not exist/.test(f),
    ),
  );
  assert.ok(v.failures.some((f) => /T2: not mentioned/.test(f)));
  assert.ok(v.failures.some((f) => /2 file\(s\) are not committed/.test(f)));
  assert.deepEqual(
    wrap("make test", "/w", "lr", [
      { name: "lr", template: "remote.sh {workspace} {cmd}" },
    ]),
    { cmd: "remote.sh /w 'make test'" },
  );
  assert.ok("error" in wrap("x", "/w", "nope", []));
});

test("认错：鉴权和额度认得出，别的不熔断", () => {
  assert.equal(
    classify('{"code":-32000,"message":"Authentication required"}'),
    "auth",
  );
  assert.equal(
    classify("You've hit your usage limit. Try again in 3 hours."),
    "quota",
  );
  assert.equal(classify("429 Too Many Requests"), "quota");
  assert.equal(classify("You exceeded your current quota"), "quota");
  assert.equal(classify("Insufficient credits to continue"), "quota");
  assert.equal(classify("HTTP 401 Unauthorized"), "auth");
  assert.equal(classify("Not logged in. Please log in first."), "auth");
  assert.equal(classify("process exited with code 1"), undefined);
  // 散词不算：这些以前都会把整家 agent 熔断
  for (const benign of [
    "context length exceeded",
    "timeout exceeded while waiting for the tool",
    "ENOENT: no such file or directory, open '/Users/me/.codex/login.json'",
    "see the credits page for attribution",
    "exit status 1401",
    "listening on port 4290",
  ])
    assert.equal(classify(benign), undefined, benign);
});

test("给管理者的一行不超过 480 字；请求把有没有默认放在问题前面", () => {
  const a = {
    id: "r2",
    kind: "question" as const,
    question: "Q".repeat(300),
    options: ["x".repeat(200), "y".repeat(200), "z"],
    noDefault: true,
    at: 0,
  };
  const l = line("[lbl]", askLine(a));
  assert.ok(l.length <= EVENT_LINE_MAX);
  assert.match(l, /^\[lbl\] ASK r2 · no default · Q/);
  assert.match(line("[x]", ["y".repeat(1000)]), /\(full: jobs__events\)$/);
});

test("规矩和信封：中文任务用中文；权限那几句由字段生成", () => {
  const zh = job({
    charter: {
      doneWhen: [],
      scope: [],
      decide: [],
      tellAfter: [],
      askFirst: [],
      language: "zh",
    },
    perms: { ...job().perms, browser: false, push: false, commit: "system" },
  });
  const r = jobRules(zh);
  assert.match(r, /你是上级直属指派的一名助手/);
  assert.match(r, /不用自己提交/);
  assert.match(r, /不要开浏览器/);
  assert.match(
    envelope(zh, "answer", "选 1", "r1"),
    /^\[Deskmate · 来自你的上级（管理者）· 自动送达 · 答复请求 r1\]/,
  );
  assert.match(jobRules(job()), /Commit your finished changes on this branch/);
});

test("报告里引的路径和行号核一遍在不在", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "refs-"));
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "src", "a.go"), "1\n2\n3\n");
  fs.mkdirSync(path.join(dir, "src", "lib"));
  const got = checkRefs(
    dir,
    "see src/a.go:2 and src/a.go:233 and src/nope.go, src/lib, and/or n/a",
  );
  assert.deepEqual(got, [
    { ref: "src/a.go:2", exists: true },
    { ref: "src/a.go:233", exists: false },
    { ref: "src/nope.go", exists: false },
    { ref: "src/lib", exists: true },
  ]);
});

test("验收的基线对比：基线上过、现在不过是回归；基线上也不过是本来就失败（不算它的）", async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "base-"));
  const g = (...a: string[]) => execFileSync("git", a, { cwd: repo });
  g("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(repo, "a.txt"), "a\n");
  g("add", "-A");
  g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  const base = String(g("rev-parse", "HEAD")).trim();
  const j = (cmd: string) =>
    job({
      acceptance: {
        checks: [{ name: "c", cmd, baseline: true, timeoutS: 5 }],
        items: [],
        requireCommit: false,
        autoContinue: 0,
      },
    });
  // 在基线的临时工作区里（路径带 deskmate-base-）：reg 过、pre 不过；在它的工作区里两条都不过
  const run = async (d: string, cmd: string) => ({
    exit: d.includes("deskmate-base-") && cmd === "reg" ? 0 : 1,
    tail: "x",
    ms: 1,
  });
  const reg = await accept({
    job: j("reg"),
    dir: repo,
    repo,
    base,
    uncommitted: 0,
    runners: [],
    run,
  });
  assert.equal(reg.checks[0]?.verdict, "regression");
  assert.equal(reg.failures.length, 1);
  const pre = await accept({
    job: j("pre"),
    dir: repo,
    repo,
    base,
    uncommitted: 0,
    runners: [],
    run,
  });
  assert.equal(pre.checks[0]?.verdict, "pre_existing");
  assert.equal(pre.failures.length, 0);
  // 基线上根本跑不起来（找不到命令 127、不能执行 126、超时 124）：不是「本来就失败」，照没过算
  for (const code of [127, 126, 124]) {
    const broken = await accept({
      job: j(`broken${code}`),
      dir: repo,
      repo,
      base,
      uncommitted: 0,
      runners: [],
      run: async (d: string) => ({
        exit: d.includes("deskmate-base-") ? code : 1,
        tail: "x",
        ms: 1,
      }),
    });
    assert.equal(broken.checks[0]?.verdict, "fail", String(code));
    assert.equal(broken.failures.length, 1, String(code));
  }
});

test("禁用命令：规则本身带 && 的整条比，单条的按 && ; || 拆开逐段比", () => {
  const j = job({
    perms: {
      ...job().perms,
      denyCommands: ["npm run build && npm publish*", "rm -rf*"],
    },
  });
  assert.equal(
    forbidden(j, "npm run build && npm publish --tag x"),
    "npm run build && npm publish*",
  );
  assert.equal(forbidden(j, "cd a; rm -rf dist"), "rm -rf*");
  assert.equal(forbidden(j, "npm run build"), undefined);
});
