import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { DUR, EASE } from "./motion.ts";

const css = fs.readFileSync(path.join(import.meta.dirname, "../index.css"), "utf8");
const root = css.slice(css.lastIndexOf(":root {"));

test("五档时长：lib/motion.ts 和 index.css 的 --dur-1～5 一样", () => {
  for (const [n, ms] of Object.entries(DUR)) {
    assert.match(root, new RegExp(`--dur-${n}: ${ms}ms;`), `--dur-${n}`);
  }
});

test("曲线：lib/motion.ts 和 index.css 的同名变量一样", () => {
  assert.ok(root.includes(`--ease-out-soft: ${EASE.outSoft};`));
  assert.ok(root.includes(`--ease-pop: ${EASE.pop};`));
  assert.ok(root.includes(`--ease-move: ${EASE.move};`));
});
