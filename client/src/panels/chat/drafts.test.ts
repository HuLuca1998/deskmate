import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_DRAFT_CHARS, MAX_DRAFTS, parseDrafts, putDraft, withQueued } from "./drafts.ts";

describe("草稿存盘", () => {
  it("读回来逐项检查，坏的丢掉", () => {
    assert.deepEqual(parseDrafts(null), {});
    assert.deepEqual(parseDrafts("{"), {});
    assert.deepEqual(parseDrafts("[1]"), {});
    const got = parseDrafts(
      JSON.stringify({
        a: { text: "hi", at: 1 },
        b: { text: 3, at: 1 },
        c: { text: "", at: 1 },
        d: { text: "x", at: "1" },
      }),
    );
    assert.deepEqual(got, { a: { text: "hi", at: 1 } });
  });

  it("空字符串删掉这一份，太长截断", () => {
    let d = putDraft({}, "a", "写了一半", 1);
    assert.equal(d.a?.text, "写了一半");
    d = putDraft(d, "a", "   ", 2);
    assert.equal(d.a, undefined);
    assert.equal(putDraft({}, "b", "x".repeat(MAX_DRAFT_CHARS + 9), 1).b?.text.length, MAX_DRAFT_CHARS);
  });

  it("超过上限淘汰最旧的", () => {
    let d = {};
    for (let i = 0; i < MAX_DRAFTS + 3; i++) d = putDraft(d, `s${i}`, "t", i);
    const ids = Object.keys(d);
    assert.equal(ids.length, MAX_DRAFTS);
    assert.ok(!ids.includes("s0") && !ids.includes("s2"));
    assert.ok(ids.includes(`s${MAX_DRAFTS + 2}`));
  });
});

it("草稿带着传好的附件：只有附件也留着；附件坏了整组丢、字还在", () => {
  const img = { kind: "image", name: "a.png", stored: `${"a".repeat(32)}.png`, mime: "image/png", size: 3 };
  const d = putDraft({}, "a", { text: "", files: [img as never] }, 1);
  assert.deepEqual(parseDrafts(JSON.stringify(d)).a?.files, [img]);
  const bad = parseDrafts(JSON.stringify({ a: { text: "hi", at: 1, files: [{ kind: "image", name: "x" }] } }));
  assert.deepEqual(bad.a, { text: "hi", at: 1 });
  assert.equal(parseDrafts(JSON.stringify({ a: { text: "", at: 1, files: [] } })).a, undefined);
});

it("排着队没发的话跟草稿一起存：字按顺序接在草稿前面、附件并在一起；没有排队的原样", () => {
  const f = (name: string) => ({ name, kind: "file", stored: name }) as never;
  const draft = { text: "still typing", files: [f("c.txt")] };
  assert.equal(withQueued(draft, []), draft);
  assert.deepEqual(
    withQueued(draft, [
      { text: "after this, do X", files: [f("a.png")] },
      { text: "", files: [f("b.png")] },
      { text: "then Y", files: [] },
    ]),
    { text: "after this, do X\nthen Y\nstill typing", files: [f("a.png"), f("b.png"), f("c.txt")] },
  );
  assert.deepEqual(withQueued({ text: "" }, [{ text: "only queued", files: [] }]), { text: "only queued" });
});
