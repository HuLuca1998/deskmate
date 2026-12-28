import assert from "node:assert/strict";
import fs from "node:fs";
import type http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { readEnvelope } from "../contract/api/envelope.ts";
import { ROUTES } from "../contract/api/routes.ts";
import { readProjects } from "../contract/chat/views.ts";
import { testCore } from "../testing/core.ts";
import { mountAll } from "./mount.ts";
import { createApiServer, listen } from "./server.ts";

/**
 * 项目的文件夹不在了，走真装配、真 git、真接口看一遍：清单里标出来；项目设置读分支、「在访达中显示」
 * 回 40410 带路径（以前读分支回「不是 git 仓库」，显示什么都没做却回成功）。
 */
const TOKEN = "d".repeat(32);
const home = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "deskmate-pmiss-")),
);
const revealed: string[] = [];
const core = await testCore({
  homeDir: path.join(home, "home"),
  folders: {
    pickFolder: async () => undefined,
    reveal: (dir) => revealed.push(dir),
  },
});
let server: http.Server;
let base = "";
before(async () => {
  server = createApiServer({
    token: TOKEN,
    router: mountAll(core.services),
    events: core.events,
  });
  base = `http://127.0.0.1:${await listen(server)}`;
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await core.dispose();
  fs.rmSync(home, { recursive: true, force: true });
});

async function api(
  route: keyof typeof ROUTES,
  opts: { query?: Record<string, string>; json?: unknown } = {},
) {
  const r = ROUTES[route];
  const qs = opts.query ? `?${new URLSearchParams(opts.query)}` : "";
  const res = await fetch(`${base}${r.path}${qs}`, {
    method: r.method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      ...(opts.json === undefined
        ? {}
        : { "Content-Type": "application/json" }),
    },
    ...(opts.json === undefined ? {} : { body: JSON.stringify(opts.json) }),
  });
  const e = readEnvelope(await res.json());
  assert.ok(e, "回的是信封");
  return { status: res.status, ...e };
}

test("文件夹不在的项目：清单里带 missing；读分支、在访达中显示回 40410 带路径", async () => {
  const dir = path.join(home, "proj");
  fs.mkdirSync(dir);
  const added = await api("projectsAdd", { json: { path: dir } });
  const id = (added.data as { project: { id: string } }).project.id;
  // 在的时候：不带 missing，读分支照常（不是仓库），显示调得到系统
  assert.equal(
    readProjects((await api("projectsList")).data)[0]?.missing,
    undefined,
  );
  const plain = await api("projectsListBranches", { query: { id } });
  assert.deepEqual(plain.data, { repo: false, branches: [] });
  assert.equal((await api("projectsOpen", { json: { id } })).code, 0);
  assert.deepEqual(revealed, [dir]);

  fs.rmSync(dir, { recursive: true });
  assert.equal(
    readProjects((await api("projectsList")).data)[0]?.missing,
    true,
  );
  const branches = await api("projectsListBranches", { query: { id } });
  assert.deepEqual(
    [branches.status, branches.code, branches.msg, branches.params],
    [404, 40410, "err.chat.projectDirMissing", { path: dir }],
  );
  const open = await api("projectsOpen", { json: { id } });
  assert.deepEqual(
    [open.status, open.code, open.params],
    [404, 40410, { path: dir }],
  );
  assert.deepEqual(revealed, [dir], "文件夹不在：没有去调系统的显示");
});
