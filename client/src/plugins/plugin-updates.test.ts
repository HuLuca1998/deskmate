import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginInfo, StagedPlugin } from "../../../server/src/contract/plugins/info.ts";
import { type UpdateDeps, updateMany, upgradeNeedsReview } from "./plugin-updates.ts";

const OLD = "a".repeat(40);
const NEW = "b".repeat(40);

const noAdds: NonNullable<StagedPlugin["upgrade"]> = {
  from: OLD,
  addedHosts: [],
  addedMedia: false,
  addedTools: false,
  mcpChanged: [],
};

function staged(id: string, commit: string, upgrade: StagedPlugin["upgrade"] = noAdds): StagedPlugin {
  return { token: `t-${id}`, manifest: {} as StagedPlugin["manifest"], source: `s-${id}`, commit, upgrade };
}

test("要不要再点头：什么都没多要就不用；多要任何一样、改了 MCP、不是更新都要", () => {
  assert.equal(upgradeNeedsReview(staged("x", NEW)), false);
  const { upgrade: _drop, ...fresh } = staged("x", NEW);
  assert.equal(upgradeNeedsReview(fresh), true, "没装过的不算更新");
  const cases: Partial<NonNullable<StagedPlugin["upgrade"]>>[] = [
    { addedHosts: ["api.example.com"] },
    { addedMedia: true },
    { addedPet: true },
    { addedSystemMonitor: true },
    { addedTools: true },
    { addedWorkspace: ["git"] },
    { mcpChanged: ["srv"] },
    { addedContext: true },
    { addedFreeTools: ["memory_save"] },
    { grewDataQuota: 8 },
  ];
  for (const c of cases)
    assert.equal(upgradeNeedsReview(staged("x", NEW, { ...noAdds, ...c })), true, JSON.stringify(c));
  assert.equal(upgradeNeedsReview(staged("x", NEW, { ...noAdds, addedWorkspace: [] })), false);
});

test("一键更新：没多要的直接装，多要的留给主人，同一个提交算最新，出错的不拦后面的", async () => {
  const installed: string[] = [];
  const order: string[] = [];
  const deps: UpdateDeps = {
    async upgrade(id) {
      order.push(id);
      if (id === "broken") throw new Error("pluginIncompatible");
      if (id === "same") return staged(id, OLD);
      if (id === "greedy") return staged(id, NEW, { ...noAdds, addedHosts: ["evil.example"] });
      return staged(id, NEW);
    },
    async install(token) {
      installed.push(token);
      return [] as PluginInfo[];
    },
    installedCommit: () => OLD,
  };
  const got = await updateMany(["plain", "greedy", "broken", "same", "plain2"], deps);
  assert.deepEqual(
    got.map((o) => [o.id, o.kind]),
    [
      ["plain", "installed"],
      ["greedy", "review"],
      ["broken", "failed"],
      ["same", "latest"],
      ["plain2", "installed"],
    ],
  );
  assert.deepEqual(installed, ["t-plain", "t-plain2"], "只装了没多要东西的");
  assert.deepEqual(order, ["plain", "greedy", "broken", "same", "plain2"], "一个接一个");
  const review = got[1];
  assert.ok(review?.kind === "review" && review.staged.token === "t-greedy", "审批卡拿得到这次的 token");
});
