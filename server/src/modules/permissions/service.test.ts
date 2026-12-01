import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type PermissionId,
  type PermissionStatus,
  readPermissions,
} from "../../contract/permissions.ts";
import { EventHub } from "../../http/events-hub.ts";
import { PermissionService } from "./service.ts";

function setup(initial: Partial<Record<PermissionId, PermissionStatus>> = {}) {
  const status: Record<PermissionId, PermissionStatus> = {
    accessibility: "denied",
    screen: "notDetermined",
    microphone: "granted",
    notifications: "unknown",
    ...initial,
  };
  const calls: string[] = [];
  const events = new EventHub();
  const seen: { type: string; payload: unknown }[] = [];
  events.subscribe((e) => seen.push({ type: e.type, payload: e.payload }));
  const service = new PermissionService(events, {
    status: (id) => status[id],
    ask: async (id) => {
      calls.push(`ask ${id}`);
      if (id === "screen") status.screen = "granted";
    },
    openSettings: (id) => calls.push(`open ${id}`),
  });
  return { service, status, calls, seen };
}

test("列表四样、固定顺序；变了才推 permissions.changed", () => {
  const { service, status, seen } = setup();
  assert.deepEqual(
    service.list().items.map((i) => i.id),
    ["accessibility", "screen", "microphone", "notifications"],
  );
  service.refresh();
  service.refresh();
  status.accessibility = "granted";
  service.refresh();
  assert.equal(seen.filter((e) => e.type === "permissions.changed").length, 2);
});

test("请求：还没问过的弹系统询问；问过的（拒了）打开系统设置；辅助功能两样都做", async () => {
  const { service, calls } = setup();
  await service.request("screen");
  await service.request("microphone");
  await service.request("accessibility");
  assert.deepEqual(calls, [
    "ask screen",
    "open microphone",
    "ask accessibility",
    "open accessibility",
  ]);
});

test("要用之前问一声：有就 true；没有就推 permissions.needed 让客户端弹窗", () => {
  const { service, seen } = setup();
  assert.deepEqual(service.require("microphone"), { granted: true });
  assert.deepEqual(service.require("accessibility"), { granted: false });
  assert.deepEqual(
    service.require("notifications"),
    { granted: false },
    "系统不告诉的也弹窗，带去看",
  );
  assert.deepEqual(
    seen.filter((e) => e.type === "permissions.needed").map((e) => e.payload),
    [{ id: "accessibility" }, { id: "notifications" }],
  );
});

test("收的一端：认不出的权限、状态丢掉，按固定顺序", () => {
  assert.deepEqual(
    readPermissions({
      items: [
        { id: "microphone", status: "granted" },
        { id: "camera", status: "granted" },
        { id: "accessibility", status: "maybe" },
        { id: "screen", status: "denied" },
      ],
    }),
    [
      { id: "screen", status: "denied" },
      { id: "microphone", status: "granted" },
    ],
  );
  assert.deepEqual(readPermissions(null), []);
});
