import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentCatalog } from "../../../../server/src/contract/chat/agents.ts";
import type { ConfigStats, RoleCall } from "../../../../server/src/contract/chat/roles.ts";
import type { ConfigWords } from "../chat/chat-panels.ts";
import { configWords } from "../chat/chat-panels.ts";
import {
  callMinutes,
  filterConfigStats,
  formatChosenEntries,
  parseScoreInput,
  recentCallsDescending,
  roleFormDirty,
  scoreTone,
  UNCLASSIFIED_TASK,
  uniqueTaskTypes,
  validateRoleDraft,
} from "./roles-view.ts";

const words: ConfigWords = {
  name: (o) => (o.category === "model" ? "Model" : o.name),
  value: (o, v) => o.choices.find((c) => c.value === v)?.name ?? v,
};

test("scoreTone 按 85 / 65 两档划分语义色", () => {
  assert.equal(scoreTone(undefined), "muted");
  assert.equal(scoreTone(100), "ok");
  assert.equal(scoreTone(85), "ok");
  assert.equal(scoreTone(84), "warn");
  assert.equal(scoreTone(65), "warn");
  assert.equal(scoreTone(64), "destructive");
  assert.equal(scoreTone(0), "destructive");
});

test("formatChosenEntries 优先翻译模型表标签，按 model→thought→mode 排序，不认识的保留原键值", () => {
  const catalog: AgentCatalog = {
    fetchedAt: 1,
    options: [
      {
        id: "mode",
        name: "Mode",
        category: "mode",
        value: "agent",
        choices: [{ value: "read-only", name: "Read Only" }],
      },
      {
        id: "model",
        name: "model",
        category: "model",
        value: "gpt-6.2",
        choices: [{ value: "gpt-6.2-mini", name: "GPT 6.2 Mini" }],
      },
    ],
    efforts: [
      {
        model: "gpt-6.2-mini",
        option: {
          id: "reasoning_effort",
          name: "Reasoning",
          category: "thought_level",
          value: "medium",
          choices: [{ value: "high", name: "High" }],
        },
      },
    ],
  };
  const chips = formatChosenEntries(
    { mode: "read-only", extra: "custom", reasoning_effort: "high", model: "gpt-6.2-mini" },
    catalog,
    words,
  );
  assert.deepEqual(chips, [
    { key: "model", label: "Model", valueLabel: "GPT 6.2 Mini" },
    { key: "reasoning_effort", label: "Reasoning", valueLabel: "High" },
    { key: "mode", label: "Mode", valueLabel: "Read Only" },
    { key: "extra", label: "extra", valueLabel: "custom" },
  ]);
  assert.deepEqual(formatChosenEntries({ model: "m1" }, undefined, words), [
    { key: "model", label: "Model", valueLabel: "m1" },
  ]);
});

test("角色里的压缩线：显示成人话，不露键名", () => {
  const real = configWords((key, o) => `${key}${o?.n ? `:${o.n}` : ""}`);
  assert.deepEqual(formatChosenEntries({ compact_at: "200000" }, undefined, real), [
    { key: "compact_at", label: "chat:compact.title", valueLabel: "chat:compact.at:200k" },
  ]);
});

test("parseScoreInput 只接受 0–100 的整数字符串", () => {
  assert.equal(parseScoreInput("0"), 0);
  assert.equal(parseScoreInput("100"), 100);
  assert.equal(parseScoreInput(" 82 "), 82);
  assert.equal(parseScoreInput("101"), undefined);
  assert.equal(parseScoreInput("-1"), undefined);
  assert.equal(parseScoreInput("82.5"), undefined);
  assert.equal(parseScoreInput(""), undefined);
  assert.equal(parseScoreInput("abc"), undefined);
});

test("validateRoleDraft 校验名称与角色代码规则", () => {
  assert.deepEqual(validateRoleDraft("Code Explorer", "", false), { ok: true, codeError: false, codeTaken: false });
  assert.deepEqual(validateRoleDraft("Code Explorer", "code-explorer", false), {
    ok: true,
    codeError: false,
    codeTaken: false,
  });
  assert.deepEqual(validateRoleDraft("Code Explorer", "Bad_Code", false), {
    ok: false,
    codeError: true,
    codeTaken: false,
  });
  assert.deepEqual(validateRoleDraft("  ", "valid-code", false), { ok: false, codeError: false, codeTaken: false });
  // 编辑态代码只读，不再报代码格式错
  assert.deepEqual(validateRoleDraft("Code Explorer", "Bad_Code", true), {
    ok: true,
    codeError: false,
    codeTaken: false,
  });
});

test("配置统计筛选、任务类型提取与调用倒序、用时计算", () => {
  const configs: ConfigStats[] = [
    { agent: "codex", chosen: {}, taskType: "review", calls: 3, done: 3, failed: 0, rated: 2 },
    { agent: "agy", chosen: {}, taskType: "explore", calls: 2, done: 1, failed: 1, rated: 1 },
    { agent: "codex", chosen: {}, calls: 1, done: 1, failed: 0, rated: 0 },
  ];
  assert.deepEqual(uniqueTaskTypes(configs), ["explore", "review"]);
  assert.equal(filterConfigStats(configs, "codex", undefined).length, 2);
  assert.equal(filterConfigStats(configs, undefined, "explore").length, 1);
  assert.equal(filterConfigStats(configs, "codex", UNCLASSIFIED_TASK).length, 1);

  const calls: RoleCall[] = [
    { id: "c1", role: "a", agent: "codex", chosen: {}, parent: "p", startedAt: 0, endedAt: 90_000 },
    { id: "c2", role: "b", agent: "agy", chosen: {}, parent: "p", startedAt: 100 },
  ];
  const rev = recentCallsDescending(calls);
  assert.deepEqual(
    rev.map((c) => c.id),
    ["c2", "c1"],
  );
  assert.equal(calls[0]?.id, "c1", "不修改原数组");
  assert.equal(callMinutes(calls[0] as RoleCall), 1.5);
  assert.equal(callMinutes(calls[1] as RoleCall), undefined);
});

test("新建角色时代码撞了已有的：不让存（存下去会把那个角色盖掉）；编辑自己不算撞", () => {
  const taken = ["explorer", "doc-writer"];
  assert.deepEqual(validateRoleDraft("New", "explorer", false, taken), {
    ok: false,
    codeError: false,
    codeTaken: true,
  });
  assert.deepEqual(validateRoleDraft("New", "fresh", false, taken), { ok: true, codeError: false, codeTaken: false });
  assert.deepEqual(validateRoleDraft("Explorer", "explorer", true, taken), {
    ok: true,
    codeError: false,
    codeTaken: false,
  });
});

test("角色表单动过没有：和打开时逐项比；没动过的不算（关的时候不用问）", () => {
  const empty = { name: "", code: "", agent: "codex", chosen: {}, scenes: [], sceneInput: "", intro: "" };
  assert.equal(roleFormDirty(empty, null), false, "新建：刚打开什么都没填");
  assert.equal(roleFormDirty({ ...empty, intro: "写了半页" }, null), true);
  assert.equal(roleFormDirty({ ...empty, sceneInput: "半句" }, null), true, "场景框里没加进去的半句也算");
  assert.equal(roleFormDirty({ ...empty, sceneInput: "   " }, null), false);
  assert.equal(roleFormDirty({ ...empty, agent: "agy" }, null), true);
  const role = {
    name: "审查",
    code: "reviewer",
    agent: "codex",
    chosen: { model: "a" },
    scenes: ["x", "y"],
    intro: "i",
  };
  const same = { ...role, chosen: { model: "a" }, scenes: ["x", "y"], sceneInput: "" };
  assert.equal(roleFormDirty(same, role), false, "编辑：原样打开");
  assert.equal(roleFormDirty({ ...same, scenes: ["y", "x"] }, role), true, "场景换了顺序");
  assert.equal(roleFormDirty({ ...same, scenes: ["x"] }, role), true);
  assert.equal(roleFormDirty({ ...same, chosen: { model: "b" } }, role), true);
  assert.equal(roleFormDirty({ ...same, chosen: {} }, role), true);
  assert.equal(roleFormDirty({ ...same, chosen: { model: "a", effort: "high" } }, role), true);
});
