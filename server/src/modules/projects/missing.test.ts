import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { type Project, readProjects } from "../../contract/chat/views.ts";
import { EventHub } from "../../http/events-hub.ts";
import { JsonFile } from "../../store/json-file.ts";
import { ProjectService } from "./service.ts";

/** 项目的文件夹不在了（被删、挪走、外接盘没挂上）：清单里现查、标出来（missing），界面才有东西可画。 */

function setup(git?: { isRepo(dir: string): Promise<boolean> }) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pm-")));
  const events = new EventHub();
  const pushed: Project[][] = [];
  events.subscribe((e) => {
    if (e.type === "projects.changed") pushed.push(e.payload as Project[]);
  });
  const revealed: string[] = [];
  const make = () =>
    new ProjectService(new JsonFile(root, "projects.json"), events, {
      pickFolder: async () => undefined,
      reveal: (dir) => revealed.push(dir),
      onRemoved: () => {},
      ...(git
        ? {
            git: {
              isRepo: git.isRepo,
              remoteDefault: async () => "main",
              listBranches: async () => ["main"],
            },
          }
        : {}),
    });
  const dir = (name: string) => {
    const at = path.join(root, name);
    fs.mkdirSync(at);
    return at;
  };
  return { root, make, dir, pushed, revealed };
}

test("列项目：文件夹不在的那一项带 missing，在的不带；放回来就没有了；推送里也带；不进存盘", async () => {
  const h = setup();
  const s = h.make();
  const a = await s.add(h.dir("a"));
  const b = await s.add(h.dir("b"));
  assert.ok(a && b);
  assert.deepEqual(
    s.list().map((p) => "missing" in p),
    [false, false],
    "都在：不带这一项",
  );
  fs.rmSync(b.path, { recursive: true });
  assert.deepEqual(
    s.list().map((p) => [p.name, p.missing]),
    [
      ["a", undefined],
      ["b", true],
    ],
  );
  // 界面那一端的读法认得这一项
  assert.deepEqual(
    readProjects(JSON.parse(JSON.stringify(s.list()))),
    s.list(),
  );
  // 别的项目一改，推给界面的整张清单里也带
  s.setWorktree(a.id, false);
  assert.equal(h.pushed.at(-1)?.find((p) => p.id === b.id)?.missing, true);
  // 原处现在是个文件：也不是项目的文件夹
  fs.writeFileSync(b.path, "x");
  assert.equal(s.list()[1]?.missing, true);
  fs.rmSync(b.path);
  fs.mkdirSync(b.path);
  assert.equal("missing" in (s.list()[1] ?? {}), false, "放回来了");
  // 是现查的，不存：存盘里没有，存盘里混进来的也不认
  fs.rmSync(b.path, { recursive: true });
  s.setWorktree(a.id, true);
  s.flush();
  const file = path.join(h.root, "projects.json");
  const saved = JSON.parse(fs.readFileSync(file, "utf8")) as {
    projects: Record<string, unknown>[];
  };
  assert.equal(saved.projects.length, 2);
  assert.equal(JSON.stringify(saved).includes("missing"), false);
  for (const p of saved.projects) p.missing = true;
  fs.writeFileSync(file, JSON.stringify(saved));
  assert.deepEqual(
    h
      .make()
      .list()
      .map((p) => p.missing),
    [undefined, true],
    "a 的文件夹在：存盘里写着 missing 也不算",
  );
});

test("读入：missing 只认布尔，坏的只丢这一项", () => {
  const base = { id: "p1", name: "n", path: "/x", addedAt: 1 };
  assert.deepEqual(readProjects([{ ...base, missing: true }]), [
    { ...base, missing: true },
  ]);
  assert.deepEqual(readProjects([{ ...base, missing: "yes" }]), [base]);
});
