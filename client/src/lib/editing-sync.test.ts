import assert from "node:assert/strict";
import test from "node:test";
import { createEditingSync, type EditingState, readEditingState } from "./editing-sync.ts";

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flushMicrotasks = () => new Promise<void>((r) => setTimeout(r, 0));

test("readEditingState：校验 unknown 输入，非法字段安全兜底", () => {
  assert.deepEqual(readEditingState(null), { editing: false, seq: 0 });
  assert.deepEqual(readEditingState("true"), { editing: false, seq: 0 });
  assert.deepEqual(readEditingState({ editing: "yes", seq: -1 }), { editing: false, seq: 0 });
  assert.deepEqual(readEditingState({ editing: true, seq: 1.5 }), { editing: true, seq: 0 });
  assert.deepEqual(readEditingState({ editing: true, seq: 7 }), { editing: true, seq: 7 });
});

test("快速退出再重进编辑：旧写回包与迟到 WS 回声不得把状态打回 false", async () => {
  const sync = createEditingSync();
  const applied: boolean[] = [];
  const sent: { value: boolean; res: ReturnType<typeof deferred<EditingState>> }[] = [];
  const send = (value: boolean) => {
    const res = deferred<EditingState>();
    sent.push({ value, res });
    return res.promise;
  };
  let errors = 0;

  // 1) 退出编辑（发请求 #1: false）
  sync.set(
    false,
    send,
    (v) => applied.push(v),
    () => {
      errors += 1;
    },
  );
  assert.deepEqual(applied, [false]);
  assert.equal(sent.length, 1);

  // 2) 1 帧后立刻重进编辑（合并排队，不并发发第二条）
  sync.set(
    true,
    send,
    (v) => applied.push(v),
    () => {
      errors += 1;
    },
  );
  assert.deepEqual(applied, [false, true]);
  assert.equal(sent.length, 1, "上一条还在途，不并发发第二条请求");

  // 3) 请求 #1（false, seq=6）返回，同时 WS 也推回 seq=6 的 false 回声
  assert.ok(sent[0]);
  sent[0].res.resolve({ editing: false, seq: 6 });
  sync.onEvent(false, 6, (v) => applied.push(v));
  await flushMicrotasks();

  // 不应写入 false，且自动接着发请求 #2（true）
  assert.deepEqual(applied, [false, true]);
  assert.equal(sent.length, 2);
  assert.ok(sent[1]);
  assert.equal(sent[1].value, true);

  // 4) 请求 #2（true, seq=7）返回
  sent[1].res.resolve({ editing: true, seq: 7 });
  await flushMicrotasks();
  assert.deepEqual(applied, [false, true, true]);

  // 5) 即使 seq=6 的旧 WS 回声在请求 #2 之后才迟到，也不能打回 false
  sync.onEvent(false, 6, (v) => applied.push(v));
  sync.onEvent(true, 7, (v) => applied.push(v));
  assert.deepEqual(applied, [false, true, true]);
  assert.equal(errors, 0);

  // 6) 之后其他窗口发起的更新（seq=8）照常生效
  sync.onEvent(false, 8, (v) => applied.push(v));
  assert.deepEqual(applied, [false, true, true, false]);
});

test("本地写期间收到更新的外部窗口 WS 事件：本地写完成后补上外部结果", async () => {
  const sync = createEditingSync();
  const applied: boolean[] = [];
  const req = deferred<EditingState>();
  sync.set(
    true,
    () => req.promise,
    (v) => applied.push(v),
    () => {},
  );
  // 外部窗口（seq=9）在本地写（seq=8）之后切回了 false，且 WS 先一步到达
  sync.onEvent(false, 9, (v) => applied.push(v));
  assert.deepEqual(applied, [true], "在途期间暂不应用");

  req.resolve({ editing: true, seq: 8 });
  await flushMicrotasks();
  assert.deepEqual(applied, [true, true, false], "收尾后补上 seq 更大的外部事件");
});

test("初始 getEditing 晚于本地点击返回时，不得用旧值覆盖；reset 后新序号生效", async () => {
  const sync = createEditingSync();
  const applied: boolean[] = [];
  const epochBefore = sync.epoch();
  sync.set(
    true,
    () => Promise.resolve({ editing: true, seq: 5 }),
    (v) => applied.push(v),
    () => {},
  );
  assert.equal(sync.acceptFetch({ editing: false, seq: 0 }, epochBefore, true), true);
  await flushMicrotasks();

  sync.onReset();
  sync.onEvent(false, 1, (v) => applied.push(v));
  assert.equal(applied.at(-1), false);
});
