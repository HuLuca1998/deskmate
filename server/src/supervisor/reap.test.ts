import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readStartTime, reapOrphans } from "./reap.ts";
import { Supervisor } from "./supervisor.ts";

for (const scenario of ["匹配", "启动时间不匹配", "owner 仍存活"] as const) {
  test(`reapOrphans：${scenario}`, { timeout: 5000 }, async (t) => {
    const supervisor = new Supervisor({});
    t.after(() => supervisor.stopAll(100));
    const dir = await mkdtemp(join(tmpdir(), "deskmate-reap-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const runFile = join(dir, "children.json");

    const dead = spawn(process.execPath, ["-e", ""]);
    await once(dead, "exit");
    const owner = dead.pid;
    assert.ok(owner);
    assert.throws(() => process.kill(owner, 0), { code: "ESRCH" });

    const { proc } = supervisor.spawn({
      key: "orphan",
      kind: "mcp",
      command: process.execPath,
      args: ["-e", "setInterval(() => {}, 1000)"],
      env: {},
    });
    const pid = proc.pid;
    assert.ok(pid);
    const exited = once(proc, "exit");
    const started = await readStartTime(pid);
    assert.ok(started);
    await writeFile(
      runFile,
      JSON.stringify({
        version: 1,
        owner: scenario === "owner 仍存活" ? process.pid : owner,
        children: [
          {
            key: "orphan",
            pid,
            started:
              scenario === "启动时间不匹配" ? `wrong ${started}` : started,
          },
        ],
      }),
    );

    assert.equal(await reapOrphans(runFile), scenario === "匹配" ? 1 : 0);
    if (scenario === "匹配") {
      assert.deepEqual(await exited, [null, "SIGKILL"]);
      assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    } else {
      process.kill(pid, 0);
    }
    if (scenario === "owner 仍存活") await access(runFile);
    else await assert.rejects(access(runFile), { code: "ENOENT" });
  });
}
