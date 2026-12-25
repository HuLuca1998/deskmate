import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { ToolId } from "../contract/environment.ts";
import { type PlanContext, planJobs } from "./plan.ts";
import type { Found } from "./scan.ts";

/** 造一个 nvm 那样的前缀：bin/node、bin/npm 都在 */
function prefix(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dm-plan-"));
  fs.mkdirSync(path.join(root, "bin"));
  for (const f of ["node", "npm"])
    fs.writeFileSync(path.join(root, "bin", f), "", { mode: 0o755 });
  return root;
}

function ctx(have: Partial<Record<ToolId, Found[]>>): PlanContext {
  return {
    tools: "/Users/x/.deskmate/tools",
    arch: "arm64",
    fetch: () => Promise.reject(new Error("offline")),
    env: { PATH: "/usr/bin" },
    active: (id) => have[id]?.[0],
    copies: (id) => have[id] ?? [],
  };
}

const nodeAt = (p: string): Found => ({
  path: `${p}/bin/node`,
  real: `${p}/bin/node`,
  dir: `${p}/bin`,
  source: "nvm",
});
const brew: Found = {
  path: "/opt/homebrew/bin/brew",
  real: "/opt/homebrew/bin/brew",
  dir: "/opt/homebrew/bin",
  source: "brew",
};

test("装 npm 包：有 node 用它旁边的 npm，装进 Deskmate 自己的目录", () => {
  const p = prefix();
  const [job, ...rest] = planJobs(
    [{ tool: "codexAcp", action: "install" }],
    ctx({ node: [nodeAt(p)] }),
  );
  assert.equal(rest.length, 0);
  assert.equal(job?.after.length, 0);
  assert.match(
    job?.command ?? "",
    /\/bin\/npm install -g --prefix \S+\/tools\/npm @agentclientprotocol\/codex-acp@latest$/,
  );
});

test("装 npm 包：没有 node 就先排上自己装 node，npm 包等它", () => {
  const jobs = planJobs(
    [
      { tool: "codexAcp", action: "install" },
      { tool: "codex", action: "install" },
      { tool: "node", action: "install" },
    ],
    ctx({}),
  );
  assert.deepEqual(
    jobs.map((j) => j.tool),
    ["node", "codexAcp", "codex"],
    "node 只排一次，排在最前",
  );
  const node = jobs[0];
  assert.match(
    node?.command ?? "",
    /^download nodejs\.org LTS \(darwin-arm64\)/,
  );
  assert.deepEqual(jobs[1]?.after, [node?.id]);
  assert.deepEqual(jobs[2]?.after, [node?.id]);
  assert.match(jobs[1]?.command ?? "", /tools\/node\/bin\/npm install/);
  // 两个包装进同一个前缀：排在同一条队里，不同时跑
  assert.ok(jobs[1]?.lane?.startsWith("npm:"));
  assert.equal(jobs[1]?.lane, jobs[2]?.lane);
});

test("Homebrew 的项：有 brew 才排，排进同一条队；没有就不排", () => {
  const [job] = planJobs(
    [{ tool: "agy", action: "install" }],
    ctx({ brew: [brew] }),
  );
  assert.equal(job?.command, "brew install --cask antigravity-cli");
  assert.equal(job?.lane, "brew");
  assert.equal(
    planJobs([{ tool: "agy", action: "install" }], ctx({})).length,
    0,
  );
});

test("更新 npm 装的那份：用同一个前缀的 npm，装回那个前缀", () => {
  const p = prefix();
  const copy: Found = {
    path: `${p}/bin/codex-acp`,
    real: `${p}/lib/node_modules/@agentclientprotocol/codex-acp/dist/index.js`,
    dir: `${p}/bin`,
    source: "npm",
    prefix: p,
    pkg: "@agentclientprotocol/codex-acp",
  };
  const other = prefix();
  const [job] = planJobs(
    [{ tool: "codexAcp", action: "update", copy: copy.real }],
    ctx({ node: [nodeAt(other)], codexAcp: [copy] }),
  );
  assert.equal(
    job?.command,
    `${p}/bin/npm install -g --prefix ${p} @agentclientprotocol/codex-acp@latest`,
    "用那一份自己前缀的 npm，装回那个前缀，不用别的 node",
  );
  assert.ok(!job?.command.includes(other));
  assert.equal(
    job?.copy,
    copy.real,
    "任务记着更新的是哪一份，界面在那一行转圈",
  );
});

test("更新：指明的那份找不到就跳过，不顺手改别的；同一项只排一次", () => {
  const cask: Found = {
    path: "/opt/homebrew/bin/agy",
    real: "/opt/homebrew/Caskroom/antigravity-cli/1.5.22/agy",
    dir: "/opt/homebrew/bin",
    source: "brew",
    formula: "antigravity-cli",
    cask: true,
  };
  const c = ctx({ brew: [brew], agy: [cask] });
  assert.equal(
    planJobs([{ tool: "agy", action: "update", copy: "/elsewhere/agy" }], c)
      .length,
    0,
  );
  const jobs = planJobs(
    [
      { tool: "agy", action: "update", copy: cask.real },
      { tool: "agy", action: "update", copy: cask.real },
    ],
    c,
  );
  assert.deepEqual(
    jobs.map((j) => j.command),
    ["brew upgrade --cask antigravity-cli"],
  );
});
