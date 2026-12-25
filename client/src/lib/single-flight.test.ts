import assert from "node:assert/strict";
import { test } from "node:test";
import { singleFlight } from "./single-flight.ts";

test("同一件事还没回来时再来一次：只发一次，两次拿到同一个结果；回来之后再来就重新发", async () => {
  const f = singleFlight<number>();
  let calls = 0;
  let release: (n: number) => void = () => {};
  const fn = () => {
    calls += 1;
    return new Promise<number>((r) => {
      release = r;
    });
  };
  const a = f.run("k", fn);
  const b = f.run("k", fn);
  assert.equal(a, b);
  assert.equal(calls, 1);
  release(7);
  assert.equal(await a, 7);
  assert.equal(f.size, 0);
  const c = f.run("k", fn);
  assert.equal(calls, 2, "回来之后是新的一次");
  release(8);
  assert.equal(await c, 8);
});

test("几件不同的事同时在跑：都回来了才算闲", async () => {
  const f = singleFlight<string>();
  let idle = 0;
  const gates: (() => void)[] = [];
  const fn = (v: string) => () =>
    new Promise<string>((r) => {
      gates.push(() => r(v));
    });
  const a = f.run("a", fn("a"), () => idle++);
  const b = f.run("b", fn("b"), () => idle++);
  gates[0]?.();
  await a;
  assert.equal(idle, 0, "还有一件在跑");
  gates[1]?.();
  await b;
  assert.equal(idle, 1);
});

test("当场就抛错、当场就回来的：这一项不留在表里，下一次照常能发", async () => {
  const f = singleFlight<number>();
  let idle = 0;
  let calls = 0;
  const boom = (): Promise<number> => {
    calls += 1;
    throw new Error("sync");
  };
  await assert.rejects(
    f.run("k", boom, () => idle++),
    /sync/,
  );
  assert.equal(f.size, 0, "以前这一项永远留着");
  assert.equal(idle, 1);
  await assert.rejects(
    f.run("k", boom, () => idle++),
    /sync/,
  );
  assert.equal(calls, 2, "第二次真的又调了一遍，不是拿上一次的结果");
  assert.equal(await f.run("k", () => Promise.resolve(3)), 3);
  assert.equal(f.size, 0);
});
