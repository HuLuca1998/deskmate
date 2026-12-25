import assert from "node:assert/strict";
import { test } from "node:test";
import { settingsLedger } from "./settings-ledger.ts";

type S = { size: number; theme: string };
const apply = (base: S, raw: unknown): S => ({ ...base, ...(raw as Partial<S>) });

test("几个改动接连没存上：回到服务确认过的那份，不停在某个没存上的值上", () => {
  const l = settingsLedger(apply);
  const server: S = { size: 1, theme: "dark" };
  const a = { size: 2 };
  const b = { size: 3 };
  const c = { size: 4 };
  assert.deepEqual(l.begin(server, a), { size: 2, theme: "dark" });
  // 第二个改动发出时，缓存里已经是第一个的乐观值
  assert.deepEqual(l.begin({ size: 2, theme: "dark" }, b), { size: 3, theme: "dark" });
  assert.deepEqual(l.begin({ size: 3, theme: "dark" }, c), { size: 4, theme: "dark" });
  // 按先后失败：以前第二个失败时改回「它动之前的值」——第一个的乐观值 2
  assert.deepEqual(l.failed(a), { size: 4, theme: "dark" }, "后面两个还在路上，照样显示它们");
  assert.deepEqual(l.failed(b), { size: 4, theme: "dark" });
  assert.deepEqual(l.failed(c), server, "全没存上：回到确认过的那份");
});

test("一个存上、一个没存上：显示的是存上的那份；在路上的接着叠在服务回的那份上", () => {
  const l = settingsLedger(apply);
  const server: S = { size: 1, theme: "dark" };
  const a = { size: 2 };
  const b = { theme: "light" };
  l.begin(server, a);
  l.begin({ size: 2, theme: "dark" }, b);
  // 第一个存上了，服务回的那份里还没有第二个：第二个接着叠上去，主题不闪回去
  assert.deepEqual(l.saved(a, { size: 2, theme: "dark" }), { size: 2, theme: "light" });
  assert.deepEqual(l.failed(b), { size: 2, theme: "dark" }, "第二个没存上：只拿掉它");
});

test("没有在路上的改动时，缓存里那份就是确认过的（推送、重取写进来的新值算数）", () => {
  const l = settingsLedger(apply);
  const a = { size: 2 };
  l.begin({ size: 1, theme: "dark" }, a);
  l.saved(a, { size: 2, theme: "dark" });
  // 这中间别处改了主题（推送写进缓存）
  const b = { size: 9 };
  l.begin({ size: 2, theme: "light" }, b);
  assert.deepEqual(l.failed(b), { size: 2, theme: "light" });
});
