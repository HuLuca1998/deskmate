import assert from "node:assert/strict";
import { test } from "node:test";
import type { JobView } from "../contract/environment.ts";
import { JobRunner, type JobSpec } from "./jobs.ts";

/** 一个手动放行的任务：记下开始的先后，等测试说成败 */
function gate(id: string, order: string[], extra: Partial<JobSpec> = {}) {
  let done!: (ok: boolean) => void;
  const spec: JobSpec = {
    id,
    tool: "node",
    action: "install",
    command: id,
    after: [],
    run: ({ signal }) =>
      new Promise((resolve, reject) => {
        order.push(id);
        done = (ok) => (ok ? resolve() : reject(new Error(`${id} broke`)));
        signal.addEventListener("abort", () => reject(new Error("aborted")));
      }),
    ...extra,
  };
  return { spec, finish: (ok = true) => done(ok) };
}

const tick = () => new Promise((r) => setTimeout(r, 5));
const stateOf = (r: JobRunner, id: string) =>
  r.views().find((j) => j.id === id)?.state;

test("调度：没依赖的一起跑，依赖的等前一项好了再跑", async () => {
  const order: string[] = [];
  const r = new JobRunner(
    () => {},
    () => {},
  );
  const a = gate("a", order);
  const b = gate("b", order);
  const c = gate("c", order, { after: ["a"], copy: "/x/bin/codex" });
  r.start([a.spec, b.spec, c.spec]);
  await tick();
  assert.equal(
    r.views().find((j) => j.id === "c")?.copy,
    "/x/bin/codex",
    "更新哪一份带到任务上",
  );
  assert.equal("copy" in (r.views().find((j) => j.id === "a") ?? {}), false);
  assert.deepEqual(order, ["a", "b"]);
  assert.equal(stateOf(r, "c"), "queued");
  a.finish();
  await tick();
  assert.deepEqual(order, ["a", "b", "c"]);
  b.finish();
  c.finish();
  await tick();
  assert.equal(r.busy(), false);
});

test("调度：一项失败，只拖住依赖它的；Homebrew 的一个接一个", async () => {
  const order: string[] = [];
  const finished: JobView[] = [];
  const r = new JobRunner(
    () => {},
    (j) => finished.push(j),
  );
  const a = gate("a", order);
  const dep = gate("dep", order, { after: ["a"] });
  const b1 = gate("b1", order, { lane: "brew" });
  const b2 = gate("b2", order, { lane: "brew" });
  r.start([a.spec, dep.spec, b1.spec, b2.spec]);
  await tick();
  assert.deepEqual(order, ["a", "b1"], "同一条队里第二个先等着");
  a.finish(false);
  await tick();
  assert.equal(stateOf(r, "a"), "failed");
  assert.equal(stateOf(r, "dep"), "cancelled");
  assert.equal(r.views().find((j) => j.id === "dep")?.error, "dependency");
  b1.finish();
  await tick();
  assert.deepEqual(order, ["a", "b1", "b2"]);
  b2.finish();
  await tick();
  assert.deepEqual(finished.map((j) => `${j.id}:${j.state}`).sort(), [
    "a:failed",
    "b1:done",
    "b2:done",
    "dep:cancelled",
  ]);
});

test("取消：排着的直接取消，跑着的停下记成已取消", async () => {
  const order: string[] = [];
  const r = new JobRunner(
    () => {},
    () => {},
  );
  const a = gate("a", order, { lane: "brew" });
  const b = gate("b", order, { lane: "brew" });
  r.start([a.spec, b.spec]);
  await tick();
  assert.equal(r.cancel("b"), true);
  assert.equal(stateOf(r, "b"), "cancelled");
  assert.equal(r.cancel("a"), true);
  await tick();
  assert.equal(stateOf(r, "a"), "cancelled");
  assert.equal(r.cancel("a"), false, "做完了的不能再取消");
  assert.deepEqual(order, ["a"], "取消了的不会再开始");
});

test("并发：接连开几批，新的和还在跑的一起跑；同一份已经在更新的不开第二个，等它的改等正在跑的", async () => {
  const order: string[] = [];
  const r = new JobRunner(
    () => {},
    () => {},
  );
  const a = gate("a", order, {
    tool: "codexAcp",
    action: "update",
    copy: "/p/acp",
  });
  r.start([a.spec]);
  await tick();
  const b = gate("b", order, {
    tool: "codex",
    action: "update",
    copy: "/p/codex",
  });
  const again = gate("a2", order, {
    tool: "codexAcp",
    action: "update",
    copy: "/p/acp",
  });
  const c = gate("c", order, { after: ["a2"] });
  r.start([b.spec, again.spec, c.spec]);
  await tick();
  assert.deepEqual(order, ["a", "b"], "第二批的 b 不等第一批的 a");
  assert.equal(stateOf(r, "a2"), undefined, "同一份不开第二个");
  assert.deepEqual(r.views().find((j) => j.id === "c")?.after, ["a"]);
  assert.equal(stateOf(r, "c"), "queued");
  a.finish();
  await tick();
  assert.equal(stateOf(r, "c"), "running", "正在跑的那个好了，等它的接着跑");
  b.finish();
  c.finish();
  await tick();
});
