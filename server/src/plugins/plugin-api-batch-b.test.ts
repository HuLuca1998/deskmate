import assert from "node:assert/strict";
import { test } from "node:test";
import { readManifest } from "../contract/plugins/manifest.ts";
import { PLUGIN_API_VERSION } from "../contract/plugins/version.ts";
import { EventHub } from "../http/events-hub.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import { PluginState } from "../modules/plugins/state.ts";
import { handlePluginApi } from "./plugin-api.ts";

const parsed = readManifest({
  id: "batch-b",
  name: "b",
  description: "d",
  version: "1.0.0",
  engines: { deskmate: "^1.6" },
  main: "main.js",
  permissions: { hosts: ["https://example.com"], media: true, tools: true },
  contributes: {
    settings: {
      fields: [
        { key: "n", type: "number", label: "N", default: 0, min: 0, max: 5 },
      ],
    },
  },
});
assert.ok(parsed.ok);
const m = parsed.manifest;

test("B4 getContext 能力表、写设置校验并回整份值，reportError 保留 phase", async (t) => {
  const state = new PluginState({}, new EventHub());
  t.after(() => state.flush());
  const errors: unknown[] = [];
  const service = {
    active: () => ({ manifest: m }),
    updateSettings: (id: string, values: unknown) => ({
      values: state.patchSettings(id, m.settings.fields, values),
    }),
    reportError: (...args: unknown[]) => errors.push(args),
  } as unknown as PluginService;
  const deps = { service, state };
  const call = async (action: string, body?: unknown) => {
    const response = await handlePluginApi(
      new Request(
        `deskmate-plugin://batch-b/__api/v1/${action}`,
        body === undefined
          ? {}
          : {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body),
            },
      ),
      m.id,
      deps,
    );
    return (await response.json()) as {
      code: number;
      data: Record<string, unknown>;
      params: unknown;
    };
  };
  assert.deepEqual((await call("getContext")).data.api, {
    version: PLUGIN_API_VERSION,
    granted: {
      ...m.permissions,
      workspace: { files: false, git: false, gitWrite: false },
      context: false,
      freeTools: [],
      dataQuota: 1,
    },
  });
  assert.deepEqual((await call("setSettings", { values: { n: 3 } })).data, {
    n: 3,
  });
  assert.equal((await call("setSettings", { values: { n: 9 } })).code, 40001);
  assert.equal(
    (await call("setSettings", { values: { n: "bad" } })).code,
    40001,
  );
  assert.equal(
    (await call("subscribe", { stream: "unknown", topics: [] })).code,
    40001,
  );
  assert.deepEqual((await call("getPresence")).data, { open: 0, visible: 0 });
  await call("reportError", { message: "activation" });
  await call("reportError", { message: "unhandled", phase: "runtime" });
  assert.deepEqual(errors, [
    [m.id, "activation", undefined],
    [m.id, "unhandled", "runtime"],
  ]);
  assert.equal(
    (await call("broadcast", { topic: "invalid topic" })).code,
    40001,
  );
  assert.notEqual(
    (await call("broadcast", { topic: "valid", data: "x".repeat(65536) })).code,
    0,
  );
});
