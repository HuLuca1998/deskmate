import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BrowserWindow } from "electron";
import type { SettingsService } from "../modules/settings/service.ts";
import type { UiService } from "../modules/ui/service.ts";

/**
 * 自查 --only=mcp：设置里的 MCP 分类（adr-016 2026-12-07 补记）。自查态的数据目录是空的，先经本机接口加两条主人的服务——
 * 一条是 app 自己当 Node 跑的最小 stdio 服务（能连上、有工具、带一个要加密的环境变量），
 * 一条是连不上的网址（看出错的样子）——再打开设置切到 MCP 分类、点开第一行，深浅主题各截一张。
 */

// 最小的 stdio MCP 服务：initialize、tools/list、tools/call 三样
const FAKE_SERVER = `
const rl = require("node:readline").createInterface({ input: process.stdin });
const tools = [
  { name: "search_notes", title: "Search notes", description: "Search the owner's notes by keyword and return matching titles.", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  { name: "add_note", description: "Save a short note on this computer. Long descriptions get clamped to two lines in the list and can be expanded to read the rest of the text.", inputSchema: { type: "object" } },
];
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
rl.on("line", (l) => {
  const r = JSON.parse(l);
  if (r.id === undefined) return;
  if (r.method === "initialize") return send({ id: r.id, result: { protocolVersion: r.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "notes", version: "1" } } });
  if (r.method === "tools/list") return send({ id: r.id, result: { tools } });
  send({ id: r.id, result: { content: [{ type: "text", text: "ok" }] } });
});`;

export async function runMcpCheck(
  win: BrowserWindow,
  services: {
    settings: SettingsService;
    ui: UiService;
  },
  shot: (name: string, from?: BrowserWindow) => Promise<void>,
  wait: (ms: number) => Promise<unknown>,
): Promise<void> {
  // 单个参数有长度上限，脚本写进临时文件再交路径
  const script = path.join(
    os.tmpdir(),
    `deskmate-shots-mcp-${process.pid}.cjs`,
  );
  fs.writeFileSync(script, FAKE_SERVER);
  try {
    const config = {
      mcpServers: {
        notes: {
          command: process.execPath,
          args: [script],
          env: { ELECTRON_RUN_AS_NODE: "1", NOTES_TOKEN: "selfcheck" },
        },
        "remote-docs": { type: "http", url: "http://127.0.0.1:59231/mcp" },
      },
    };
    const added = await win.webContents.executeJavaScript(`(async () => {
      const e = await window.deskmate.getEndpoint();
      const r = await fetch(e.base + "/api/v1/mcp/addServers", {
        method: "POST",
        headers: { Authorization: "Bearer " + e.token, "Content-Type": "application/json" },
        body: JSON.stringify({ config: ${JSON.stringify(JSON.stringify(config))} }),
      });
      const j = await r.json();
      return j.code === 0 ? j.data.servers.map((s) => s.id + ":" + s.status).join(",") : JSON.stringify(j);
    })()`);
    console.log(`MCP added: ${added}`);

    services.settings.patch({
      appearance: { palette: "graphite", mode: "dark" },
    });
    services.ui.openSettings("mcp");
    await wait(2000);

    // 点开第一行（notes），看目标、调用前、工具列表
    const expanded = await win.webContents.executeJavaScript(`(() => {
      const b = document.querySelector('[data-mcp-server="owner.notes"] button[aria-expanded]');
      b?.click();
      return Boolean(b);
    })()`);
    console.log(`MCP expanded notes row: ${expanded}`);
    await wait(500);

    // 量帧：展开、收起 notes 那一行各三次，期间逐帧记间隔（docs/rules/08-motion.md §2，判定看 slowFrames 是否为 0）
    const frames = await win.webContents.executeJavaScript(`(async () => {
      const btn = () => document.querySelector('[data-mcp-server="owner.notes"] button[aria-expanded]');
      const deltas = [];
      let last, run = true;
      const loop = (t) => { if (last !== undefined) deltas.push(t - last); last = t; if (run) requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
      for (let i = 0; i < 6; i++) { btn()?.click(); await new Promise((r) => setTimeout(r, 450)); }
      run = false;
      const sorted = [...deltas].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
      return { frames: deltas.length, medianMs: +median.toFixed(1), maxMs: +(sorted.at(-1) ?? 0).toFixed(1), slowFrames: deltas.filter((d) => d > median * 1.5).length };
    })()`);
    console.log(
      `FRAMES ${JSON.stringify({ label: "mcp-row-expand", ...frames })}`,
    );
    await wait(300);

    for (const mode of ["dark", "light"] as const) {
      services.settings.patch({ appearance: { palette: "graphite", mode } });
      await wait(900);
      await shot(`mcp-graphite-${mode}`);
    }

    // 连不上的那条：点开看出错横幅
    await win.webContents.executeJavaScript(`(() => {
      const row = document.querySelector('[data-mcp-server="owner.remote-docs"]');
      row?.querySelector("button[aria-expanded]")?.click();
      setTimeout(() => row?.scrollIntoView({ block: "end" }), 50);
    })()`);
    await wait(900);
    await shot("mcp-graphite-light-error");
    services.ui.closeSettings();
    await wait(300);
  } finally {
    fs.rmSync(script, { force: true });
  }
}
