import assert from "node:assert/strict";
import { test } from "node:test";
import type { SystemSnapshot } from "../../contract/system-monitor.ts";
import { type SystemCollectorLike, SystemMonitorService } from "./service.ts";

function fakeSnapshot(ts: number): SystemSnapshot {
  return {
    timestampMs: ts,
    uptimeSeconds: 100,
    chip: "Apple M4 Pro",
    loadAvg: [1, 1, 1],
    cpu: {
      totalPct: 20,
      userPct: 15,
      systemPct: 5,
      idlePct: 80,
      eCorePct: 30,
      pCorePct: 15,
      eCoreCount: 4,
      pCoreCount: 8,
      cores: [],
    },
    memory: {
      totalBytes: 100,
      usedBytes: 50,
      appBytes: 30,
      wiredBytes: 10,
      compressedBytes: 10,
      freeBytes: 50,
      swapUsedBytes: 0,
      swapTotalBytes: 0,
      pressurePct: 20,
      pressureLevel: "normal",
    },
    gpu: { available: true, usagePct: 10 },
    disk: { readBps: 0, writeBps: 0, volumes: [] },
    network: {
      rxBps: 0,
      txBps: 0,
      interfaceName: "en0",
      rxTotalBytes: 0,
      txTotalBytes: 0,
    },
    battery: { present: false, percent: 100, charging: false, pluggedIn: true },
    top: { cpu: [], memory: [], network: [], disk: [], power: [] },
  };
}

test("SystemMonitorService：按需启停，零订阅停止 macmon 与定时采集", async () => {
  let started = 0;
  let stopped = 0;
  let fastCalls = 0;
  let slowCalls = 0;
  const collector: SystemCollectorLike = {
    startMacmon: () => {
      started += 1;
    },
    stopMacmon: () => {
      stopped += 1;
    },
    collectFast: async () => {
      fastCalls += 1;
      return fakeSnapshot(Date.now());
    },
    collectSlow: async () => {
      slowCalls += 1;
    },
  };
  const service = new SystemMonitorService(collector);
  assert.equal(started, 0);

  const got: SystemSnapshot[] = [];
  const unsub1 = service.subscribe((s) => got.push(s));
  const unsub2 = service.subscribe((s) => got.push(s));
  assert.equal(started, 1, "只启动一次采集循环");
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(fastCalls >= 1 && slowCalls >= 1);
  assert.ok(got.length >= 1);

  unsub1();
  assert.equal(stopped, 0, "还有第二个订阅者时不停");
  unsub2();
  assert.equal(stopped, 1, "最后一个订阅者断开立刻停止");
});
