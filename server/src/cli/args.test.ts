import assert from "node:assert/strict";
import { test } from "node:test";
import { parseArgs, patchFrom, routeLines } from "./args.ts";

test("资源 + 动作 → 调哪个接口；--json 在哪都认", () => {
  assert.deepEqual(parseArgs(["status"]), {
    command: { kind: "call", route: "appGetInfo", body: undefined },
    json: false,
  });
  assert.deepEqual(parseArgs(["--json", "settings", "get"]).command, {
    kind: "call",
    route: "settingsGet",
    body: undefined,
  });
  assert.equal(parseArgs(["settings", "get", "--json"]).json, true);
  assert.deepEqual(parseArgs(["open", "settings", "about"]).command, {
    kind: "call",
    route: "uiOpenSettings",
    body: { tab: "about" },
  });
  assert.deepEqual(parseArgs(["pins", "pin", "home"]).command, {
    kind: "call",
    route: "pinsPin",
    body: { panel: "home" },
  });
  assert.deepEqual(parseArgs(["pins", "unpin", "home"]).command, {
    kind: "call",
    route: "pinsUnpin",
    body: { panel: "home" },
  });
  assert.equal(parseArgs(["pins", "pin"]).command.kind, "help");
  assert.deepEqual(parseArgs(["update", "apply"]).command, {
    kind: "call",
    route: "updateApply",
    body: undefined,
  });
  assert.deepEqual(parseArgs(["update", "pause"]).command, {
    kind: "call",
    route: "updatePause",
    body: undefined,
  });
  assert.deepEqual(parseArgs(["permissions", "require", "screen"]).command, {
    kind: "call",
    route: "permissionsRequire",
    body: { id: "screen" },
  });
  assert.equal(parseArgs(["permissions", "require"]).command.kind, "help");
  assert.equal(parseArgs(["events"]).command.kind, "events");
  assert.equal(parseArgs([]).command.kind, "help");
  assert.equal(parseArgs(["rm", "-rf"]).command.kind, "help");
});

test("settings set：a.b=值 拼成嵌套的改动，值按类型转", () => {
  assert.deepEqual(
    patchFrom(["appearance.mode=dark", "menu.width=200", "x=true"]),
    {
      appearance: { mode: "dark" },
      menu: { width: 200 },
      x: true,
    },
  );
  assert.deepEqual(
    patchFrom(["appearance.mode=dark", "appearance.palette=forest"]),
    {
      appearance: { mode: "dark", palette: "forest" },
    },
  );
});

test("settings set：写错的不发，给帮助", () => {
  assert.equal(patchFrom(["nokey"]), undefined);
  assert.equal(patchFrom(["=x"]), undefined);
  assert.equal(patchFrom(["a..b=1"]), undefined);
  assert.equal(patchFrom(["__proto__.x=1"]), undefined);
  assert.equal(patchFrom([]), undefined);
  assert.equal(parseArgs(["settings", "set", "oops"]).command.kind, "help");
});

test("routes 列出路由表的每一条", () => {
  const lines = routeLines();
  assert.ok(lines.length > 5);
  assert.ok(
    lines.some((l) => l.startsWith("GET    /api/v1/settings/getSettings")),
  );
});
