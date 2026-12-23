import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { EventHub } from "../../http/events-hub.ts";
import { JsonFile } from "../../store/json-file.ts";
import { RoleService } from "./service.ts";

function service() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "roles-"));
  return new RoleService(
    new JsonFile(root, "roles.json"),
    new JsonFile(root, "calls.json"),
    new EventHub(),
  );
}

test("新建角色时给的代码已经有角色在用：拒绝，原来那个角色原样留着；带同一个代码去改照常能改", () => {
  const roles = service();
  const first = roles.save(
    { code: "explorer", name: "Explorer", agent: "codex", intro: "reads code" },
    "owner",
  );
  assert.throws(() =>
    roles.save(
      { code: "explorer", create: true, name: "Other", agent: "codex" },
      "owner",
    ),
  );
  assert.deepEqual(roles.get("explorer"), first);
  // 改：不带 create
  const edited = roles.save(
    { code: "explorer", name: "Explorer 2", agent: "codex" },
    "owner",
  );
  assert.equal(edited.name, "Explorer 2");
  assert.equal(edited.createdAt, first.createdAt);
  // 新建不给代码：从名字起一个没人用的
  const auto = roles.save(
    { create: true, name: "Explorer", agent: "codex" },
    "owner",
  );
  assert.notEqual(auto.code, "explorer");
  assert.equal(roles.view().roles.length, 2);
});
