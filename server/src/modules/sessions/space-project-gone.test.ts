import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { realSpaces, until } from "../../testing/real-spaces.ts";

/**
 * 项目的文件夹不在的时候重开工作区（adr-031 补记 2026-12-28）：现在开不了不等于以后开不了。
 * 以前这时把对话存着的工作区、分支、基础分支抹掉，文件夹回来以后这个对话永久改在主检出里干。
 */

test("项目的文件夹不在时取消归档、说话：存着的工作区不动、不说「改在项目目录里干」；文件夹回来后照常重开", async () => {
  const h = await realSpaces();
  try {
    const { id, dir } = await h.open();
    const before = h.sessions.raw(id);
    assert.ok(before?.cwd && before.branch && before.base);
    // 归档时是干净的：工作区和分支都清掉了
    await h.sessions.update(id, { archived: true });
    assert.equal(fs.existsSync(dir), false);

    // 项目的文件夹挪走了
    fs.renameSync(h.project, `${h.project}-moved`);
    await h.sessions.update(id, { archived: false });
    const kept = h.sessions.raw(id);
    assert.deepEqual(
      [kept?.cwd, kept?.branch, kept?.base],
      [before.cwd, before.branch, before.base],
      "存着的工作区、分支、基础分支都还在",
    );
    assert.equal(
      h.notices(id).some((t) => /could not be recreated/.test(t)),
      false,
      JSON.stringify(h.notices(id)),
    );
    // 这时说话：起进程那一步自己报「项目的文件夹不在了」，存盘照样不动
    h.sessions.send(id, "hello");
    await until(() => h.errors(id).includes("err.chat.dirMissing"));
    assert.equal(h.sessions.raw(id)?.cwd, before.cwd);
    assert.equal(
      h.notices(id).some((t) => /could not be recreated/.test(t)),
      false,
    );

    // 文件夹放回来：下一句话前从同一个基础分支重开在原来的目录
    fs.renameSync(`${h.project}-moved`, h.project);
    h.sessions.send(id, "hello again");
    await until(() => fs.existsSync(dir));
    await until(() => h.notices(id).some((t) => /new one was created/.test(t)));
    assert.equal(h.sessions.raw(id)?.cwd, dir);
    assert.equal(h.sessions.cwdOf(id), dir);
    await until(() => h.status(id) === "ready");
  } finally {
    await h.dispose();
  }
});
