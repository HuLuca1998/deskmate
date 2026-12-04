import assert from "node:assert/strict";
import { test } from "node:test";
import type { EnvironmentView, ToolCopy, ToolView } from "../../../../../server/src/contract/environment.ts";
import { attention, homeOf, installRequests, sourceLabel, tilde, updates } from "./env-view.ts";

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
