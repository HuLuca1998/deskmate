import assert from "node:assert/strict";
import { test } from "node:test";
import { type SessionMeta, upsertSession } from "./views.ts";

test("清单里换上一条新元数据：有就换、没有就加，最近动过的在前；没变的还是原来的对象", () => {
  const s = (id: string, updatedAt: number) =>
    ({ id, updatedAt }) as unknown as SessionMeta;
  const a = s("a", 1);
  const b = s("b", 2);
  const list = [b, a];
  const next = upsertSession(list, s("a", 3));
  assert.deepEqual(
    next.map((x) => [x.id, x.updatedAt]),
    [
      ["a", 3],
      ["b", 2],
    ],
  );
  assert.equal(next[1], b);
  assert.deepEqual(
    upsertSession(list, s("c", 0)).map((x) => x.id),
    ["b", "a", "c"],
  );
  assert.deepEqual(list, [b, a]);
});
