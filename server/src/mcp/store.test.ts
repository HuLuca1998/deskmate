import assert from "node:assert/strict";
import { test } from "node:test";
import { keepMounts, type Mount, touchMount } from "./store.ts";

/** 对话的 MCP 挂载留哪些：最近用过的，不是最近建的 */

const mount = (token: string, role?: "manager"): Mount => ({
  token,
  label: token,
  readonly: false,
  at: 0,
  ...(role ? { role } : {}),
});

test("一直在用的老对话不被新对话挤掉：用到的挪到最后，只留最近用过的那几个；管理者的不占名额", () => {
  const all = [mount("old"), mount("m", "manager"), mount("b"), mount("c")];
  // 不挪：按建的先后，最老的那个被挤掉（它的 agent 进程手里还是这个令牌）
  assert.deepEqual(
    keepMounts([...all, mount("new")], 3).map((m) => m.token),
    ["m", "b", "c", "new"],
  );
  // 老对话起进程时认了一次令牌：它成了最近用过的，被挤掉的是最久没用的
  const used = touchMount(all, "old");
  assert.deepEqual(
    used.map((m) => m.token),
    ["m", "b", "c", "old"],
  );
  assert.deepEqual(
    keepMounts([...used, mount("new")], 3).map((m) => m.token),
    ["m", "c", "old", "new"],
  );
  // 本来就在最后、没有这个令牌：原样那一份（调用方凭这个决定要不要写盘）
  assert.equal(touchMount(used, "old"), used);
  assert.equal(touchMount(used, "nope"), used);
});
