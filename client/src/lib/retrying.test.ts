import assert from "node:assert/strict";
import { test } from "node:test";
import { retrying } from "./retrying.ts";

test("没成就隔一会儿再试：中途成了就回结果；都试完还不成抛最后一次的错", async () => {
  const waited: number[] = [];
  const sleep = async (ms: number) => {
    waited.push(ms);
  };
  let calls = 0;
  const got = await retrying(
    async () => {
      calls++;
      if (calls < 3) throw new Error(`no ${calls}`);
      return "ok";
    },
    [10, 20, 30],
    sleep,
  );
  assert.equal(got, "ok");
  assert.deepEqual(waited, [10, 20]);
  calls = 0;
  await assert.rejects(
    retrying(
      async () => {
        calls++;
        throw new Error(`no ${calls}`);
      },
      [1, 2],
      sleep,
    ),
    /no 3/,
  );
  assert.equal(calls, 3, "第一次加两次重试");
});
