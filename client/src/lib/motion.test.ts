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

const motionCss = fs.readFileSync(path.join(import.meta.dirname, "../motion.css"), "utf8");

test("编辑态角标与空格子走可打断 @starting-style transition，且 dm-pop-in 不再从极小比例冒出", () => {
  assert.match(motionCss, /@starting-style\s*\{[\s\S]*\.dm-edit-badge\s*\{[\s\S]*scale\(0\.88\)/);
  assert.match(motionCss, /\.dm-edit-badge\[data-leaving\]\s*\{[\s\S]*opacity:\s*0/);
  assert.match(motionCss, /@starting-style\s*\{[\s\S]*\.dm-edit-slot\s*\{[\s\S]*scale\(0\.92\)/);
  assert.match(motionCss, /\.dm-edit-slot\[data-leaving\]\s*\{[\s\S]*opacity:\s*0/);
  assert.doesNotMatch(motionCss, /@keyframes\s+(dm-pop-out|dm-slot-in)\b/);
  const pop = /@keyframes\s+dm-pop-in\s*\{[\s\S]*?scale\(([\d.]+)\)/.exec(motionCss);
  assert.ok(pop && Number(pop[1]) >= 0.85, `dm-pop-in 起始缩放应 >= 0.85，实际 ${pop?.[1]}`);
});

test("减少动态效果：不一刀切压成 0.01ms，去位移缩放与装饰循环，加载图标改无位移透明度呼吸并保留淡入过渡", () => {
  const reduced = motionCss.slice(motionCss.indexOf("@media (prefers-reduced-motion: reduce)"));
  assert.ok(reduced.includes("@media (prefers-reduced-motion: reduce)"), "存在减少动态效果媒体查询");
  assert.doesNotMatch(reduced, /0\.01ms/, "不再把全部时长一刀切压成 0.01ms");
  assert.match(reduced, /--dur-1:\s*120ms;/);
  assert.match(reduced, /--dur-2:\s*120ms;/);
  assert.match(reduced, /@keyframes\s+enter-rise\s*\{\s*from\s*\{\s*opacity:\s*0;\s*\}\s*\}/);
  assert.match(reduced, /\.animate-breathe[\s\S]*animation:\s*none;/);
  assert.match(reduced, /\.animate-spin\s*\{\s*animation:\s*dm-breathe\b/);
  assert.match(reduced, /\.dm-tooltip\s*\{\s*transition-property:\s*opacity;\s*\}/);
});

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
