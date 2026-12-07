import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_SETTINGS,
  type IslandSettings,
} from "../../contract/settings.ts";
import { EventHub } from "../../http/events-hub.ts";
import { IslandService } from "./service.ts";

function setup(initial: Partial<IslandSettings> = {}) {
  let settings: IslandSettings = { ...DEFAULT_SETTINGS.island, ...initial };
  const calls: string[] = [];
  const events = new EventHub();
  const service = new IslandService(events, {
    screen: () => ({
      bounds: { x: 0, y: 0, width: 1512, height: 982 },
      workArea: { x: 0, y: 38, width: 1512, height: 944 },
      internal: true,
    }),
    settings: () => settings,
    window: {
      setBounds: () => calls.push("bounds"),
      setInteractive: (inside) => calls.push(`interactive:${inside}`),
      setVisible: (visible) => calls.push(`visible:${visible}`),
    },
    openClient: () => calls.push("open"),
    toggleClient: () => calls.push("toggle"),
    closeClient: () => calls.push("close"),
  });
  return {
    service,
    calls,
    setSettings: (next: Partial<IslandSettings>) => {
      settings = { ...settings, ...next };
    },
  };
}

test("灵动岛开关关闭时隐藏窗口并强制点击穿透，重新打开后恢复显示", () => {
  const { service, calls, setSettings } = setup({ enabled: true });
  service.sync();
  assert.equal(service.isVisible(), true);
  assert.ok(calls.includes("visible:true"));

  calls.length = 0;
  service.reportHover(true);
  assert.deepEqual(calls, ["interactive:true"]);

  calls.length = 0;
  setSettings({ enabled: false });
  service.sync();
  assert.equal(service.isVisible(), false);
  assert.deepEqual(calls, ["visible:false", "interactive:false"]);

  // 隐藏状态下 hover 与进入编辑都不能打开点击接收
  calls.length = 0;
  service.reportHover(true);
  service.setEditing(true);
  assert.deepEqual(calls, ["interactive:false", "interactive:false"]);

  // 重新开启后恢复显示
  calls.length = 0;
  setSettings({ enabled: true });
  service.sync();
  assert.equal(service.isVisible(), true);
  assert.deepEqual(calls, ["visible:true"]);
});
