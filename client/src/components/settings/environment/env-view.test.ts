import assert from "node:assert/strict";
import { test } from "node:test";
import type { EnvironmentView, ToolCopy, ToolView } from "../../../../../server/src/contract/environment.ts";
import {
  activeCopyOf,
  attention,
  envSummary,
  homeOf,
  installRequests,
  lastLogLine,
  selectableMissing,
  sourceLabel,
  tilde,
  updatableCopiesOf,
  updates,
  updating,
} from "./env-view.ts";

const copy = (over: Partial<ToolCopy>): ToolCopy => ({
  path: "/opt/homebrew/bin/x",
  real: "/opt/homebrew/Cellar/x/1/bin/x",
  source: "brew",
  updatable: true,
  removable: false,
  onPath: true,
  ...over,
});
const tool = (over: Partial<ToolView>): ToolView => ({
  id: "node",
  group: "base",
  bin: "node",
  copies: [],
  pinnedMissing: false,
  needs: [],
  installable: true,
  terminal: false,
  ...over,
});
const view = (tools: ToolView[]): EnvironmentView => ({
  tools,
  jobs: [],
  shell: { ok: true, path: "/bin/zsh" },
  checking: false,
});

test("来源的说法：npm 装在 nvm 某一版底下的说出是哪一版", () => {
  assert.deepEqual(sourceLabel(copy({ source: "npm", prefix: "/Users/x/.nvm/versions/node/v25.6.1" })), {
    key: "settings:env.source.npmNvm",
    params: { version: "v25.6.1" },
  });
  assert.deepEqual(sourceLabel(copy({ source: "npm", prefix: "/opt/homebrew" })), { key: "settings:env.source.npm" });
  assert.deepEqual(sourceLabel(copy({ source: "brew" })), { key: "settings:env.source.brew" });
});

test("家目录换成 ~：从路径里猜出家目录", () => {
  const home = homeOf(["/opt/homebrew/bin/x", "/Users/luca/.nvm/x"]);
  assert.equal(home, "/Users/luca");
  assert.equal(tilde("/Users/luca/.nvm/x", home), "~/.nvm/x");
  assert.equal(tilde("/opt/x", home), "/opt/x");
});

test("全部更新：只算有新版且能更新的那几份", () => {
  const env = view([
    tool({
      id: "codex",
      copies: [
        copy({ real: "/a", latest: "2.0.0" }),
        copy({ real: "/b", latest: "2.0.0", updatable: false }),
        copy({ real: "/c" }),
      ],
    }),
  ]);
  assert.deepEqual(updates(env), [{ tool: "codex", action: "update", copy: "/a" }]);
});

test("装勾选的：勾了但已经装上、或这里装不了的不算", () => {
  const env = view([
    tool({ id: "node" }),
    tool({ id: "codexAcp" }),
    tool({ id: "git", copies: [copy({})] }),
    tool({ id: "brew", installable: false, terminal: true }),
  ]);
  const picked = new Set(["node", "git", "brew"] as const);
  assert.deepEqual(installRequests(env, picked), [{ tool: "node", action: "install" }]);
});

test("菜单上的数：缺的 agent 加上有新版的项", () => {
  const env = view([
    tool({ id: "codexAcp", group: "agent" }),
    tool({ id: "node", copies: [copy({ latest: "26.0.0" })] }),
    tool({ id: "git", copies: [copy({})] }),
    tool({ id: "uv", group: "mcp" }),
  ]);
  assert.equal(attention(env), 2);
  assert.equal(attention(undefined), 0);
});

test("当前在用的那份：按 active 找，对不上退回第一份，没装回 undefined", () => {
  const a = copy({ real: "/a", version: "1.0.0" });
  const b = copy({ real: "/b", version: "2.0.0" });
  assert.equal(activeCopyOf(tool({ copies: [a, b], active: "/b" })), b);
  assert.equal(activeCopyOf(tool({ copies: [a, b], active: "/gone" })), a);
  assert.equal(activeCopyOf(tool({ copies: [] })), undefined);
});

test("可更新的份数：只留同时有 latest 且 updatable 的", () => {
  const up = copy({ real: "/a", latest: "2.0.0", updatable: true });
  const locked = copy({ real: "/b", latest: "2.0.0", updatable: false });
  const fresh = copy({ real: "/c", updatable: true });
  assert.deepEqual(updatableCopiesOf(tool({ copies: [up, locked, fresh] })), [up]);
});

test("能勾选批量装的缺失项：排除已装、不可在这里装、和正在装的", () => {
  const env: EnvironmentView = {
    ...view([
      tool({ id: "node", installable: true }),
      tool({ id: "codexAcp", installable: true }),
      tool({ id: "brew", installable: false, terminal: true }),
      tool({ id: "git", copies: [copy({})] }),
    ]),
    jobs: [{ id: "j1", tool: "node", action: "install", command: "node", state: "running", log: "", after: [] }],
  };
  assert.deepEqual(selectableMissing(env), ["codexAcp"]);
  assert.deepEqual(selectableMissing(undefined), []);
});

test("页头总览计数：统计已装、缺失、可更新份数和进行中任务", () => {
  const env: EnvironmentView = {
    ...view([
      tool({
        id: "codex",
        copies: [copy({ real: "/a", latest: "2.0.0" }), copy({ real: "/b", latest: "2.0.0", updatable: false })],
      }),
      tool({ id: "git", copies: [copy({ real: "/g" })] }),
      tool({ id: "uv" }),
    ]),
    jobs: [
      { id: "j1", tool: "uv", action: "install", command: "brew install uv", state: "queued", log: "", after: [] },
      { id: "j2", tool: "git", action: "update", command: "brew upgrade git", state: "done", log: "", after: [] },
    ],
  };
  assert.deepEqual(envSummary(env), {
    total: 3,
    installed: 2,
    missing: 1,
    updatableCopies: 1,
    activeJobs: 1,
  });
  assert.deepEqual(envSummary(undefined), {
    total: 0,
    installed: 0,
    missing: 0,
    updatableCopies: 0,
    activeJobs: 0,
  });
});

test("任务日志尾巴：忽略尾部空行并兼容回车覆盖进度", () => {
  assert.equal(lastLogLine("line1\nline2\n   \n"), "line2");
  assert.equal(lastLogLine("downloading 10%\rdownloading 80%\r"), "downloading 80%");
  assert.equal(lastLogLine("   \n\r  "), "");
});

test("正在更新：按那一份、那一项、或任何一项看；只算排着和跑着的更新；全部更新跳过已经在更新的", () => {
  const job = (state: "running" | "queued" | "done", copyReal: string, action: "update" | "install" = "update") => ({
    id: `${copyReal}-${state}`,
    tool: "codex" as const,
    action,
    command: "x",
    state,
    log: "",
    after: [],
    copy: copyReal,
  });
  const env: EnvironmentView = {
    ...view([tool({ id: "codex", copies: [copy({ real: "/a", latest: "2" }), copy({ real: "/b", latest: "2" })] })]),
    jobs: [job("running", "/a"), job("done", "/b")],
  };
  assert.equal(updating(env, "codex", "/a"), true);
  assert.equal(updating(env, "codex", "/b"), false, "跑完的不算");
  assert.equal(updating(env, "codex"), true);
  assert.equal(updating(env, "node"), false);
  assert.equal(updating(env), true);
  assert.equal(updating({ ...env, jobs: [job("queued", "/a", "install")] }), false, "装新的不算更新");
  assert.equal(updating({ ...env, jobs: [job("queued", "/b")] }, "codex", "/b"), true, "排着的也算");
  assert.deepEqual(updates(env), [{ tool: "codex", action: "update", copy: "/b" }]);
});
