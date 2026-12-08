import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readStagedPlugin } from "../../contract/plugins/info.ts";
import { EventHub } from "../../http/events-hub.ts";
import { servePluginFile } from "../../plugins/files.ts";
import { JsonFile } from "../../store/json-file.ts";
import { PluginService } from "./service.ts";
import { PluginState } from "./state.ts";

const entry = (id: string) => ({
  id,
  name: id,
  command: "node",
  args: ["a.js"],
  env: { TOKEN: "x" },
});

test("升级审批：tools 新增；MCP 增删、命令、args、env 键、其他字段和不变", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upgrade-test-"));
  const state = new PluginState({}, new EventHub());
  const service = new PluginService({
    root: path.join(dir, "installed"),
    records: new JsonFile(undefined, "registry.json"),
    state,
    events: new EventHub(),
    hosts: { start() {}, stop() {} },
    git: {
      async clone(source, _ref, dest) {
        fs.cpSync(source, dest, { recursive: true });
        return "a".repeat(40);
      },
    },
  });
  t.after(async () => {
    await service.stopAll();
    state.flush();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const source = path.join(dir, "source");
  fs.mkdirSync(source);
  const base = {
    id: "sample",
    name: "sample",
    description: "d",
    version: "1.0.0",
    engines: { deskmate: "^1.0" },
    main: "main.js",
  };
  const http = {
    id: "url",
    name: "http",
    url: "https://example.com/a",
    headers: { Authorization: "token" },
  };
  const old = [
    ...["removed", "command", "args", "env", "same", "name"].map(entry),
    http,
    { ...http, id: "headers" },
  ];
  fs.writeFileSync(path.join(source, "main.js"), "old");
  const write = (mcp: unknown[], tools: boolean) =>
    fs.writeFileSync(
      path.join(source, "deskmate-plugin.json"),
      JSON.stringify({ ...base, permissions: { tools }, contributes: { mcp } }),
    );
  write(old, false);
  const first = readStagedPlugin(await service.inspect(source, undefined));
  assert.ok(first);
  await service.install(first.token);
  let reads = 0;
  const get = async () => {
    const active = service.active("sample");
    assert.ok(active);
    return servePluginFile(
      new URL("deskmate-plugin://sample/main.js"),
      active.manifest,
      active.dir,
      undefined,
      active.commit,
      async (file) => {
        reads++;
        return new Uint8Array(await fs.promises.readFile(file));
      },
    );
  };
  await get();
  await get();
  assert.equal(reads, 1);
  fs.writeFileSync(path.join(source, "main.js"), "new");
  write(
    [
      entry("added"),
      { ...entry("command"), command: "python" },
      { ...entry("args"), args: ["b.js"] },
      { ...entry("env"), env: { OTHER: "x" } },
      entry("same"),
      { ...entry("name"), name: "renamed" },
      { ...http, url: "https://example.com/b" },
      { ...http, id: "headers", headers: { Token: "token" } },
    ],
    true,
  );
  const upgraded = readStagedPlugin(await service.upgrade("sample"));
  assert.equal(upgraded?.upgrade?.addedTools, true);
  assert.deepEqual(upgraded?.upgrade?.mcpChanged, [
    "added",
    "args",
    "command",
    "env",
    "headers",
    "name",
    "removed",
    "url",
  ]);
  assert.ok(upgraded);
  await service.install(upgraded.token);
  assert.equal(await (await get()).text(), "new");
  assert.equal(reads, 2);
  await service.setEnabled("sample", false);
  await service.setEnabled("sample", true);
  await get();
  assert.equal(reads, 3);
  const again = readStagedPlugin(await service.upgrade("sample"));
  assert.equal(again?.upgrade?.addedTools, false);
  assert.deepEqual(again?.upgrade?.mcpChanged, []);
  await service.remove("sample", true);
  await service.install(again.token);
  await get();
  assert.equal(reads, 4);
});

test("工作区升级按能力列 addedWorkspace，卸载不论 keepData 都通知撤授权", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upgrade-workspace-"));
  const events = new EventHub();
  const state = new PluginState({}, events);
  const uninstalled: string[] = [];
  const stopped: string[] = [];
  const service = new PluginService({
    root: path.join(dir, "installed"),
    records: new JsonFile(undefined, "registry"),
    state,
    events,
    hosts: { start() {}, stop() {} },
    lifecycle: {
      stopped: (id) => {
        stopped.push(id);
      },
      removed() {},
      uninstalled: (id) => {
        uninstalled.push(id);
      },
    },
    git: {
      async clone(source, _ref, dest) {
        fs.cpSync(source, dest, { recursive: true });
        return "a".repeat(40);
      },
    },
  });
  t.after(async () => {
    await service.stopAll();
    state.flush();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const source = path.join(dir, "source");
  fs.mkdirSync(source);
  const write = (workspace: unknown) =>
    fs.writeFileSync(
      path.join(source, "deskmate-plugin.json"),
      JSON.stringify({
        id: "sample",
        name: "s",
        description: "d",
        version: "1.0.0",
        engines: { deskmate: "^1.0" },
        permissions: { workspace },
      }),
    );
  const install = async () => {
    const p = readStagedPlugin(await service.inspect(source, undefined));
    assert.ok(p);
    await service.install(p.token);
  };
  write({});
  await install();
  assert.equal(service.sourceOf("sample"), source);
  write({ files: "read" });
  let p = readStagedPlugin(await service.upgrade("sample"));
  assert.ok(p);
  assert.deepEqual(p.upgrade?.addedWorkspace, ["files"]);
  await service.install(p.token);
  write({ files: "read", git: "read" });
  p = readStagedPlugin(await service.upgrade("sample"));
  assert.ok(p);
  assert.deepEqual(p.upgrade?.addedWorkspace, ["git"]);
  await service.install(p.token);
  p = readStagedPlugin(await service.upgrade("sample"));
  assert.deepEqual(p?.upgrade?.addedWorkspace, []);
  await service.setEnabled("sample", false);
  assert.equal(stopped.length, 3);
  await service.remove("sample", true);
  assert.deepEqual(uninstalled, ["sample"]);
  await install();
  await service.remove("sample", false);
  assert.deepEqual(uninstalled, ["sample", "sample"]);
});
