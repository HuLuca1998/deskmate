import assert from "node:assert/strict";
import { test } from "node:test";
import { fail, ok, readEnvelope } from "./envelope.ts";
import { ERRORS, httpStatus } from "./errors.ts";
import { formatSse, parseSse, readEvent, type ServerEvent } from "./events.ts";
import { methodForAction, PATH_PATTERN, ROUTES } from "./routes.ts";

test("路由表：路径照 /api/v1/<模块>/<动词><实体>，方法跟着动词，不重复", () => {
  const entries = Object.entries(ROUTES);
  assert.ok(entries.length > 5);
  const seen = new Set<string>();
  for (const [name, route] of entries) {
    const m = PATH_PATTERN.exec(route.path);
    assert.ok(m, `${name}: ${route.path}`);
    assert.equal(
      route.method,
      methodForAction(m?.[2] ?? ""),
      `${name}: ${route.method} ${route.path}`,
    );
    const key = `${route.method} ${route.path}`;
    assert.ok(!seen.has(key), `重复：${key}`);
    seen.add(key);
  }
});

test("方法规则：get/list 读，update/save 改，delete 删，别的 POST", () => {
  assert.equal(methodForAction("getSettings"), "GET");
  assert.equal(methodForAction("listWidgets"), "GET");
  assert.equal(methodForAction("updateSettings"), "PUT");
  assert.equal(methodForAction("saveLayout"), "PUT");
  assert.equal(methodForAction("deleteDraft"), "DELETE");
  assert.equal(methodForAction("checkUpdate"), "POST");
});

test("错误码表：码和键都不重复，前三位是 HTTP 状态，键是 err.<模块>.<名字>，都有英文说明", () => {
  const all = Object.values(ERRORS);
  assert.ok(all.length > 5);
  assert.equal(new Set(all.map((e) => e.code)).size, all.length);
  assert.equal(new Set(all.map((e) => e.key)).size, all.length);
  for (const e of all) {
    const status = httpStatus(e.code);
    assert.ok(status >= 400 && status <= 599, `${e.code}`);
    assert.ok(e.code >= 40000 && e.code <= 59999, `${e.code} 是五位数`);
    assert.match(e.key, /^err\.[a-z]+\.[a-zA-Z]+$|^err\.internal$/);
    assert.ok(/^[A-Z].*[.?]$/.test(e.hint), `${e.key} 的说明`);
  }
  assert.equal(httpStatus(0), 200);
  assert.equal(httpStatus(40001), 400);
});

test("信封：成功和失败都是同一个形状；收的一端外形不对就不收", () => {
  const good = ok({ a: 1 }, "t1");
  assert.deepEqual(readEnvelope(JSON.parse(JSON.stringify(good))), {
    ...good,
    params: {},
  });
  const bad = fail(ERRORS.invalid, { field: "x" }, "t2");
  assert.equal(readEnvelope(bad)?.code, 40001);
  assert.deepEqual(readEnvelope(bad)?.params, { field: "x" });
  for (const raw of [
    null,
    [],
    { code: "0", msg: "ok", traceId: "t" },
    { code: 0, traceId: "t" },
    { code: 1.5, msg: "x", traceId: "t" },
  ]) {
    assert.equal(readEnvelope(raw), undefined);
  }
  assert.deepEqual(
    readEnvelope({ code: 0, msg: "ok", traceId: "t", params: { a: {}, b: 2 } })
      ?.params,
    { b: 2 },
  );
});

const ev = (
  seq: number,
  type: ServerEvent["type"] = "settings.changed",
): ServerEvent => ({
  seq,
  type,
  at: "2026-12-01T00:00:00.000Z",
  payload: { n: seq },
});

test("SSE：拼出去再拆回来是同一个事件；半截留到下一块", () => {
  const wire = formatSse(ev(1)) + formatSse(ev(2));
  const cut = wire.length - 10;
  const first = parseSse(wire.slice(0, cut));
  assert.deepEqual(first.events, [ev(1)]);
  const second = parseSse(first.rest + wire.slice(cut));
  assert.deepEqual(second.events, [ev(2)]);
  assert.equal(second.rest, "");
});

test("SSE：坏的段、不认识的类型丢掉，不影响后面的", () => {
  const wire = `data: {oops\n\n${formatSse(ev(3))}data: ${JSON.stringify({ ...ev(4), type: "nope" })}\n\n${formatSse(ev(5, "ping"))}`;
  assert.deepEqual(
    parseSse(wire).events.map((e) => e.seq),
    [3, 5],
  );
  assert.equal(readEvent({ ...ev(1), seq: "1" }), undefined);
});
