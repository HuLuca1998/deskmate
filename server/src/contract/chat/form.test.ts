import assert from "node:assert/strict";
import { test } from "node:test";
import { describeForm } from "./form.ts";

// 提示由服务端按 agent 写进 _meta.deskmate（各家的写法测在 server/src/chat/agents/agents.test.ts）
const hinted = {
  type: "object",
  properties: {
    lang: {
      type: "string",
      oneOf: [
        { const: "Go", title: "Go" },
        { const: "other", title: "None of the above" },
      ],
      _meta: { deskmate: { otherIsLast: true } },
    },
    extra: { type: "string", _meta: { deskmate: { noteFor: "lang" } } },
    pin: { type: "string", _meta: { deskmate: { secret: true } } },
  },
};

test("读 _meta.deskmate：补充文字挂到题上、选了最后一项才要、密码不回显", () => {
  const [lang, extra, pin] = describeForm(hinted);
  assert.equal(lang?.other, "extra");
  assert.equal(extra?.noteFor, "lang");
  assert.equal(lang?.otherOption, "other");
  assert.equal(pin?.secret, true);
  assert.equal(pin?.noteFor, undefined);
});

test("提示是坏的、指向不存在或不是选择题的题：当普通字段", () => {
  const fields = describeForm({
    type: "object",
    properties: {
      a: {
        type: "string",
        _meta: { deskmate: { noteFor: "nope", secret: "yes" } },
      },
      b: { type: "string", _meta: { deskmate: { noteFor: "a" } } },
      c: { type: "string", _meta: { deskmate: "坏的" } },
    },
  });
  assert.deepEqual(
    fields.map((f) => [f.noteFor, f.other, f.secret]),
    [
      [undefined, undefined, undefined],
      [undefined, undefined, undefined],
      [undefined, undefined, undefined],
    ],
  );
});

test("多选、填空、数字、开关、必填、密码", () => {
  const fields = describeForm({
    type: "object",
    required: ["tags", "name"],
    properties: {
      tags: {
        type: "array",
        title: "标签",
        items: {
          anyOf: [
            { const: "a", title: "A" },
            { const: "b", title: "B" },
          ],
        },
        maxItems: 2,
      },
      name: { type: "string", title: "名字", maxLength: 20 },
      count: { type: "integer", minimum: 1, maximum: 9, default: 3 },
      ok: { type: "boolean", default: true },
      token: { type: "string", format: "password" },
      plain: { type: "string", enum: ["x", "y"], enumNames: ["叉", "歪"] },
    },
  });
  const by = Object.fromEntries(fields.map((f) => [f.name, f]));
  assert.equal(by.tags?.type, "multi");
  assert.deepEqual(
    by.tags?.options.map((o) => o.value),
    ["a", "b"],
  );
  assert.equal(by.tags?.max, 2);
  assert.equal(by.tags?.required, true);
  assert.equal(by.name?.type, "text");
  assert.equal(by.name?.required, true);
  assert.equal(by.count?.type, "number");
  assert.deepEqual(
    [by.count?.min, by.count?.max, by.count?.default],
    [1, 9, 3],
  );
  assert.equal(by.ok?.type, "boolean");
  assert.equal(by.token?.secret, true);
  assert.deepEqual(
    by.plain?.options.map((o) => o.label),
    ["叉", "歪"],
  );
  // 题名缺省用字段名
  assert.equal(by.count?.title, "count");
});

test("没有提示时名字后缀不算数（那是某一家的写法）", () => {
  const fields = describeForm({
    type: "object",
    properties: {
      q: { type: "string", oneOf: [{ const: "1", title: "1" }] },
      q_other: { type: "string" },
    },
  });
  assert.equal(fields[1]?.noteFor, undefined);
});
