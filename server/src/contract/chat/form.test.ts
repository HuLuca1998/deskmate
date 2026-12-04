import assert from "node:assert/strict";
import { test } from "node:test";
import { describeForm } from "./form.ts";

// 2026-12-03 实测录下的两家表单（adr-002 补记）
const AGY = {
  type: "object",
  properties: {
    q1: {
      type: "string",
      title: "这个新项目用哪种语言？",
      oneOf: [
        { const: "1", title: "Python" },
        { const: "2", title: "Go" },
      ],
    },
    q1_other: {
      type: "string",
      title: "Other",
      description: "Optional free-form answer to: 这个新项目用哪种语言？",
    },
  },
};

const CODEX = {
  type: "object",
  properties: {
    question_0: {
      title: "这个新项目用哪种语言？",
      _meta: { codex: { isOther: true, isSecret: false } },
      type: "string",
      oneOf: [
        { const: "Python", title: "Python" },
        { const: "Go", title: "Go" },
        {
          const: "None of the above",
          title: "None of the above",
          description: "Provide a different answer in the note field.",
        },
      ],
    },
    question_0_note: {
      type: "string",
      title: "Additional answer or note",
      _meta: {
        codex: { questionId: "question_0", role: "user_note", isSecret: false },
      },
    },
  },
};

test("agy：单选题，_other 挂到题上", () => {
  const [q, other] = describeForm(AGY);
  assert.equal(q?.type, "single");
  assert.deepEqual(
    q?.options.map((o) => [o.value, o.label]),
    [
      ["1", "Python"],
      ["2", "Go"],
    ],
  );
  assert.equal(q?.other, "q1_other");
  assert.equal(other?.noteFor, "q1");
});

test("codex：单选题，user_note 按 questionId 挂上，选项说明留着", () => {
  const [q, note] = describeForm(CODEX);
  assert.equal(q?.type, "single");
  assert.equal(
    q?.options[2]?.description,
    "Provide a different answer in the note field.",
  );
  assert.equal(q?.other, "question_0_note");
  assert.equal(note?.noteFor, "question_0");
  assert.equal(q?.otherOption, "None of the above");
  assert.equal(describeForm(AGY)[0]?.otherOption, undefined);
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

test("后缀像补充文字但没有对应的题：当普通填空", () => {
  const [f] = describeForm({
    type: "object",
    properties: { x_note: { type: "string" } },
  });
  assert.equal(f?.noteFor, undefined);
});

test("codex 的补充文字按 questionId 认，不靠名字后缀", () => {
  const fields = describeForm({
    type: "object",
    properties: {
      lang: { type: "string", oneOf: [{ const: "Go", title: "Go" }] },
      extra: {
        type: "string",
        _meta: { codex: { questionId: "lang", role: "user_note" } },
      },
    },
  });
  assert.equal(fields[0]?.other, "extra");
  assert.equal(fields[1]?.noteFor, "lang");
});
