import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

/**
 * Base UI 的菜单组标题（DropdownMenuLabel = Menu.GroupLabel）必须放在 DropdownMenuGroup 里，
 * 不然一打开菜单就抛错（Base UI error #31），整个页面被卸掉、客户端全黑。
 * 2026-12-04 侧栏「新建对话」就是这样崩的：装了两个 agent 才弹菜单，平时测不到，所以按源码守着。
 */

const SRC = path.resolve(import.meta.dirname, "../..");

function tsxFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return tsxFiles(p);
    return e.name.endsWith(".tsx") ? [p] : [];
  });
}

/** 源码里每个 <DropdownMenuLabel 出现时，前面还没关上的 <DropdownMenuGroup 有几层；0 层的行号回出来 */
function labelsOutsideGroup(source: string): number[] {
  const out: number[] = [];
  let depth = 0;
  for (const m of source.matchAll(/<(\/?)DropdownMenu(Group|Label)\b([^>]*?)(\/?)>|<DropdownMenuLabel\b/g)) {
    const [, close, kind, , selfClose] = m;
    if (kind === "Group") {
      if (close) depth = Math.max(0, depth - 1);
      else if (!selfClose) depth++;
      continue;
    }
    if (close) continue;
    if (depth === 0) out.push(source.slice(0, m.index).split("\n").length);
  }
  return out;
}

test("认得出组外的组标题", () => {
  assert.deepEqual(labelsOutsideGroup("<Menu>\n<DropdownMenuLabel>x</DropdownMenuLabel>\n</Menu>"), [2]);
  assert.deepEqual(
    labelsOutsideGroup("<DropdownMenuGroup>\n<DropdownMenuLabel className='a'>x</DropdownMenuLabel>\n</DropdownMenuGroup>"),
    [],
  );
  assert.deepEqual(
    labelsOutsideGroup("<DropdownMenuGroup></DropdownMenuGroup>\n<DropdownMenuLabel>x</DropdownMenuLabel>"),
    [2],
    "组关上之后的不算在组里",
  );
});

test("界面源码里的菜单组标题都在组里", () => {
  const files = tsxFiles(SRC).filter((f) => !f.includes(`${path.sep}ui${path.sep}`));
  const using = files.filter((f) => fs.readFileSync(f, "utf8").includes("<DropdownMenuLabel"));
  assert.ok(using.length >= 2, "应该读到用了组标题的文件");
  const bad = using.flatMap((f) =>
    labelsOutsideGroup(fs.readFileSync(f, "utf8")).map((line) => `${path.relative(SRC, f)}:${line}`),
  );
  assert.deepEqual(bad, []);
});
