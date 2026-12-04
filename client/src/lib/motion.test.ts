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

/** src 下所有 .tsx（不进 node_modules） */
function tsxFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? tsxFiles(full) : e.name.endsWith(".tsx") ? [full] : [];
  });
}

test("过渡清单里有 transform 就也要有 translate、scale：Tailwind 4 的 translate-*、scale-* 写的是这两个属性，漏了就是一下跳过去", () => {
  const src = path.join(import.meta.dirname, "..");
  const lists = tsxFiles(src).flatMap((f) =>
    [...fs.readFileSync(f, "utf8").matchAll(/transition-\[([^\] ]*)\]/g)].map((m) => ({
      file: path.relative(src, f),
      props: (m[1] ?? "").split(","),
    })),
  );
  const moving = lists.filter((l) => l.props.includes("transform"));
  assert.ok(moving.length > 10, `真读到了过渡清单（${moving.length} 处）`);
  const bad = moving.filter((l) => !l.props.includes("translate") || !l.props.includes("scale"));
  assert.deepEqual(
    bad.map((l) => `${l.file}: ${l.props.join(",")}`),
    [],
  );
});
