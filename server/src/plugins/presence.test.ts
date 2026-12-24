import assert from "node:assert/strict";
import { test } from "node:test";
import { Presence } from "./presence.ts";

test("太久没报的页面当关了；电脑睡过的那一轮不清（页面还开着，只是没机会报），之后还不报才清", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 1_000_000 });
  const p = new Presence();
  const closed: string[] = [];
  p.onClosed((id, frame) => closed.push(`${id}/${frame}`));
  p.report("lyrics", "f1", true);
  const start = Date.now();
  // 正常走：每 30 秒清扫一次，90 秒没报就关
  p.sweep(start + 30_000);
  p.sweep(start + 60_000);
  assert.deepEqual(closed, []);
  p.sweep(start + 91_000);
  assert.deepEqual(closed, ["lyrics/f1"], "一直没报的清掉");

  // 睡了十分钟：这一轮不清
  p.report("lyrics", "f2", true);
  const before = Date.now();
  p.sweep(before + 30_000);
  p.sweep(before + 30_000 + 10 * 60_000);
  assert.equal(
    p.isOpen("lyrics", "f2"),
    true,
    "睡醒的第一轮不把还开着的页面判成关了",
  );
  assert.deepEqual(closed, ["lyrics/f1"]);
  // 醒来之后界面一直没来报：照旧 90 秒后清
  const woke = before + 30_000 + 10 * 60_000;
  p.sweep(woke + 30_000);
  p.sweep(woke + 60_000);
  assert.equal(p.isOpen("lyrics", "f2"), true);
  p.sweep(woke + 91_000);
  assert.equal(p.isOpen("lyrics", "f2"), false, "醒来后还不报的照样清");
  p.stop();
});
