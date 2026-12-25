import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { Health } from "./health.ts";

/** 熔断和恢复（adr-036 §11）：额度用尽后什么时候再探 */

function make() {
  const probes: string[] = [];
  const changes: string[] = [];
  const h = new Health({
    agents: async () => [{ id: "codex", installed: true }],
    probe: async (agent) => {
      probes.push(agent);
    },
    onChange: (x, was) => changes.push(`${was}>${x.state}`),
  });
  return { h, probes, changes };
}
const MIN = 60_000;
/** 推进假时钟，并让定时器里的异步探测跑完 */
async function pass(ms: number) {
  for (let left = ms; left > 0; left -= MIN) {
    mock.timers.tick(Math.min(MIN, left));
    await Promise.resolve();
    await Promise.resolve();
  }
}

test("额度用尽、对面说了三小时后再试：这三小时里不探（握手探不出额度），到点才探并恢复", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const { h, probes, changes } = make();
    assert.equal(
      h.trip("codex", "You've hit your usage limit. Try again in 3 hours."),
      "quota",
    );
    await pass(2 * 60 * MIN + 50 * MIN);
    assert.deepEqual(probes, [], "还没到点，一次都不探");
    assert.equal(h.blocked("codex")?.reason, "quota");
    // 管理者主动体检也不把它误报成可用
    assert.equal((await h.check(true))[0]?.state, "unavailable");
    assert.deepEqual(probes, []);
    await pass(15 * MIN);
    assert.deepEqual(probes, ["codex"]);
    assert.equal(h.blocked("codex"), undefined);
    assert.deepEqual(changes, ["unknown>unavailable", "unavailable>ok"]);
    h.stop();
  } finally {
    mock.timers.reset();
  }
});

test("额度用尽、对面没说多久：5 分钟后探；恢复后马上又撞上就等 10 分钟、再撞 20 分钟，不是每五分钟来回抖", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const { h, probes } = make();
    h.trip("codex", "429 Too Many Requests");
    await pass(4 * MIN);
    assert.equal(probes.length, 0);
    await pass(2 * MIN);
    assert.equal(probes.length, 1, "第一次：五分钟");
    h.trip("codex", "429 Too Many Requests");
    await pass(6 * MIN);
    assert.equal(probes.length, 1, "第二次连着撞：五分钟不够");
    await pass(5 * MIN);
    assert.equal(probes.length, 2, "十分钟到了才探");
    h.trip("codex", "429 Too Many Requests");
    await pass(16 * MIN);
    assert.equal(probes.length, 2);
    await pass(5 * MIN);
    assert.equal(probes.length, 3, "第三次：二十分钟");
    h.stop();
  } finally {
    mock.timers.reset();
  }
});

test("鉴权出错的照旧五分钟一探", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const { h, probes } = make();
    h.trip("codex", "Authentication required");
    await pass(6 * MIN);
    assert.equal(probes.length, 1);
    h.stop();
  } finally {
    mock.timers.reset();
  }
});

test("同一次额度用尽、并行的四路同时报错：只算一轮，五分钟后就探，不是跳到四十分钟", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const { h, probes } = make();
    for (let i = 0; i < 4; i++) h.trip("codex", "429 Too Many Requests");
    await pass(4 * MIN);
    assert.equal(probes.length, 0);
    await pass(2 * MIN);
    assert.equal(probes.length, 1, "五分钟到了就探");
    h.stop();
  } finally {
    mock.timers.reset();
  }
});
