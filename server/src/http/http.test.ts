import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { memoryChat } from "../chat/memory.ts";
import { readEnvelope } from "../contract/api/envelope.ts";
import { parseSse, type ServerEvent } from "../contract/api/events.ts";
import { ROUTES } from "../contract/api/routes.ts";
import { AppService } from "../modules/app/service.ts";
import { memoryCodex } from "../modules/codex/memory.ts";
import { DiagService } from "../modules/diag/service.ts";
import { DiscordService } from "../modules/discord/service.ts";
import { DockService } from "../modules/dock/service.ts";
import { DragService } from "../modules/drag/service.ts";
import { memoryEnvironment } from "../modules/environment/memory.ts";
import { IslandService } from "../modules/island/service.ts";
import { McpService } from "../modules/mcp/service.ts";
import { MediaService } from "../modules/media/service.ts";
import { PermissionService } from "../modules/permissions/service.ts";
import { PetService } from "../modules/pet/service.ts";
import { PinService } from "../modules/pins/service.ts";
import { PlacementService } from "../modules/placements/service.ts";
import { DesktopCards } from "../modules/plugins/desktop.ts";
import { PluginService } from "../modules/plugins/service.ts";
import { PluginState } from "../modules/plugins/state.ts";
import { SettingsService } from "../modules/settings/service.ts";
import { ClientMotion } from "../modules/stage/service.ts";
import { StorageService } from "../modules/storage/service.ts";
import { SystemMonitorService } from "../modules/system-monitor/service.ts";
import { UiService } from "../modules/ui/service.ts";
import { Updater } from "../modules/update/updater.ts";
import { createDeskmateHome } from "../store/home.ts";
import { JsonFile } from "../store/json-file.ts";
import { EventHub, REPLAY_WINDOW } from "./events-hub.ts";
import { mountAll } from "./mount.ts";
import { BODY_LIMIT, createApiServer, listen } from "./server.ts";

/**
 * 起一个真的本机服务，按 docs/rules/15-api.md 把鉴权、信封、错误码、推送都真调一遍。
 * 用的是真的 service（设置、版面……），存盘落在临时目录。
 */
const TOKEN = "t".repeat(32);
let port = 0;
let server: http.Server;
const events = new EventHub();
const frames: string[] = [];
/** 假的小窗口：记下开了哪些，关的时候照真的那样回调 */
const opened = new Map<string, () => void>();
const focused: string[] = [];
/** 假的岛窗口和屏幕：记下挪到哪、接不接收点击 */
const islandCalls: string[] = [];
const islandSettings = {
  enabled: true,
  size: "m" as const,
  cols: 8,
  rows: 3,
  expanded: false,
  opacity: 1,
  background: "clear" as const,
  pinnedRows: 0,
  pet: true,
  petSkin: "mochi" as const,
};
const island = new IslandService(events, {
  screen: () => ({
    bounds: { x: 0, y: 0, width: 1512, height: 982 },
    workArea: { x: 0, y: 38, width: 1512, height: 944 },
    internal: true,
  }),
  settings: () => islandSettings,
  window: {
    setBounds: (r) => islandCalls.push(`bounds ${r.width}x${r.height}`),
    setInteractive: (inside) => islandCalls.push(`interactive ${inside}`),
    setVisible: (visible) => islandCalls.push(`visible ${visible}`),
  },
  openClient: () => islandCalls.push("openClient"),
  toggleClient: () => islandCalls.push("toggleClient"),
  closeClient: () => islandCalls.push("closeClient"),
});
const pins = new PinService(events, {
  open: (panel, onGone) => opened.set(panel, onGone),
  close: (panel) => {
    const gone = opened.get(panel);
    opened.delete(panel);
    gone?.();
  },
  focus: (panel) => focused.push(panel),
});
const testHome = createDeskmateHome(
  fs.mkdtempSync(path.join(os.tmpdir(), "api-home-")),
);
const pluginState = new PluginState(
  { stateDir: testHome.pluginsStateDir, cacheDir: testHome.pluginsCacheDir },
  events,
);
const storage = new StorageService({
  home: testHome,
  displayHomeDir: testHome.root,
  pluginState,
  events,
});
const router = mountAll({
  app: new AppService(() => ({ owner: "tester", version: "9.9.9" })),
  settings: new SettingsService(
    new JsonFile(fs.mkdtempSync(path.join(os.tmpdir(), "api-")), "s.json"),
    events,
    () => {},
  ),
  dock: new DockService(new JsonFile(undefined, "d.json")),
  diag: new DiagService((line) => frames.push(line)),
  ui: new UiService(events),
  pins,
  placements: new PlacementService(new JsonFile(undefined, "p.json"), events),
  island,
  pet: new PetService({
    file: new JsonFile(undefined, "pet.json"),
    events,
    petEnabled: () => true,
    manifestOf: () => undefined,
    activeManifestOf: () => undefined,
  }),
  drag: new DragService(events, {
    layer: { show: () => {}, hide: () => {} },
    islandPanel: () => undefined,
    clientBounds: () => undefined,
  }),
  permissions: new PermissionService(events, {
    status: () => "denied",
    ask: async () => {},
    openSettings: () => {},
  }),
  motion: new ClientMotion(
    events,
    {
      client: {
        isShown: () => false,
        isFocused: () => false,
        bounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
        show: () => {},
        hide: () => {},
        focus: () => {},
        capture: async () => null,
      },
      stage: {
        bounds: () => ({ x: 0, y: 0, width: 1512, height: 982 }),
        show: () => {},
        hide: () => {},
      },
      island: () => ({ x: 0, y: 0, width: 190, height: 38 }),
    },
    "closed",
  ),
  update: new Updater({
    currentVersion: "9.9.9",
    build: { repo: null, apiBase: "http://127.0.0.1:1", packaged: false },
    cacheDir: undefined,
    bundle: null,
    arch: "arm64",
    onChange: (state) => events.publish("update.changed", state),
    quit: () => {},
  }),
  media: new MediaService(events, undefined),
  discord: new DiscordService({
    file: new JsonFile(undefined, "discord.json"),
    events,
    media: new MediaService(events, undefined),
    ipc: undefined,
  }),
  plugins: new PluginService({
    root: fs.mkdtempSync(path.join(os.tmpdir(), "plugins-")),
    records: new JsonFile(undefined, "pl.json"),
    git: { clone: () => Promise.reject(new Error("no git in this test")) },
    hosts: { start: () => {}, stop: () => {} },
    events,
    state: pluginState,
  }),
  pluginState,
  desktop: new DesktopCards(events, {
    open: () => {},
    close: () => {},
    focus: () => {},
  }),
  storage,
  systemMonitor: new SystemMonitorService(),
  mcp: new McpService({
    file: new JsonFile(undefined, "mcp.json"),
    secretsFile: new JsonFile(undefined, "mcp-secrets.json"),
    vault: { seal: async (t) => t, open: async (t) => t },
    events,
    activePlugins: () => [],
  }),
  mcpEndpoints: {
    base: () => "http://127.0.0.1:0/mcp/",
    bridge: () => ({ command: "deskmate", args: ["mcp-bridge"], env: {} }),
  },
  environment: memoryEnvironment(events),
  codex: memoryCodex(events),
  chat: memoryChat(events),
});

before(async () => {
  server = createApiServer({ token: TOKEN, router, events, pingMs: 200 });
  port = await listen(server);
});
after(() => {
  server.closeAllConnections();
  server.close();
});

/** 用 node:http 发：fetch 不让改 Host，测 Host 检查得自己发 */
function call(
  method: string,
  url: string,
  opts: { body?: string; headers?: Record<string, string> } = {},
): Promise<{ status: number; json: unknown }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path: url,
        headers: {
          Host: `127.0.0.1:${port}`,
          Authorization: `Bearer ${TOKEN}`,
          ...opts.headers,
        },
      },
      (res) => {
        let text = "";
        res.on("data", (c) => {
          text += c;
        });
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            json: text ? JSON.parse(text) : null,
          }),
        );
      },
    );
    req.on("error", reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

const env = (r: { json: unknown }) => readEnvelope(r.json);

test("没带令牌、令牌不对：401 + 40100", async () => {
  const r = await call("GET", ROUTES.settingsGet.path, {
    headers: { Authorization: "Bearer nope" },
  });
  assert.equal(r.status, 401);
  assert.equal(env(r)?.code, 40100);
  assert.equal(env(r)?.msg, "err.auth.token");
});

test("Host 不是本机：403 + 40300（挡 DNS rebinding）", async () => {
  const r = await call("GET", ROUTES.settingsGet.path, {
    headers: { Host: `evil.example:${port}` },
  });
  assert.equal(r.status, 403);
  assert.equal(env(r)?.code, 40300);
});

test("没有这个接口 404，方法不对 405", async () => {
  assert.equal(env(await call("GET", "/api/v1/nope/getNope"))?.code, 40400);
  const r = await call("POST", ROUTES.settingsGet.path);
  assert.equal(r.status, 405);
  assert.equal(env(r)?.code, 40500);
});

test("成功：信封 code 0，带 data 和 traceId", async () => {
  const r = await call("GET", ROUTES.appGetInfo.path);
  assert.equal(r.status, 200);
  const e = env(r);
  assert.equal(e?.code, 0);
  assert.equal(e?.msg, "ok");
  assert.deepEqual(e?.data, { owner: "tester", version: "9.9.9" });
  assert.ok((e?.traceId.length ?? 0) >= 6);
});

test("改设置：不是 JSON 40000，不是对象 40001，好的生效并推 settings.changed", async () => {
  const put = (body: string) =>
    call("PUT", ROUTES.settingsUpdate.path, { body });
  assert.equal(env(await put("{oops"))?.code, 40000);
  const notObject = env(await put("[1]"));
  assert.equal(notObject?.code, 40001);
  assert.deepEqual(notObject?.params, { field: "body" });
  const seen: ServerEvent[] = [];
  const off = events.subscribe((e) => seen.push(e));
  const ok = env(await put(JSON.stringify({ appearance: { mode: "dark" } })));
  off();
  assert.equal(ok?.code, 0);
  assert.equal(
    (ok?.data as { appearance?: { mode?: string } } | undefined)?.appearance
      ?.mode,
    "dark",
  );
  assert.equal(seen[0]?.type, "settings.changed");
});

test("请求体超过 1 MB：413 + 41300", async () => {
  const r = await call("PUT", ROUTES.settingsUpdate.path, {
    body: `"${"x".repeat(BODY_LIMIT + 10)}"`,
  }).catch(() => null);
  // 超过上限时 server 可能直接断开连接；没断开的话必须是 41300
  if (r) assert.equal(env(r)?.code, 41300);
});

test("版面和帧耗时：外形不对 40001 并指出字段；好的收下", async () => {
  const bad = env(
    await call("PUT", ROUTES.dockSave.path, {
      body: JSON.stringify({ grid: 1 }),
    }),
  );
  assert.deepEqual([bad?.code, bad?.params], [40001, { field: "layout" }]);
  const stats = {
    label: "menu",
    frames: 20,
    medianMs: 13.3,
    maxMs: 14,
    slowFrames: 0,
    waitMs: 0,
  };
  assert.equal(
    env(
      await call("POST", ROUTES.diagReportFrames.path, {
        body: JSON.stringify(stats),
      }),
    )?.code,
    0,
  );
  assert.match(frames.at(-1) ?? "", /^FRAMES /);
});

test("固定到桌面：开小窗口、再点叫到前面、放回去，每次变了推 pins.changed", async () => {
  const seen: ServerEvent[] = [];
  const off = events.subscribe((e) => seen.push(e));
  const post = async (route: keyof typeof ROUTES, body: unknown) =>
    env(await call("POST", ROUTES[route].path, { body: JSON.stringify(body) }));
  const pinned = await post("pinsPin", { panel: "home" });
  assert.deepEqual(pinned?.data, { panels: ["home"] });
  assert.ok(opened.has("home"));
  assert.deepEqual((await post("pinsPin", { panel: "home" }))?.data, {
    panels: ["home"],
  });
  assert.deepEqual(focused, ["home"]);
  assert.deepEqual(env(await call("GET", ROUTES.pinsList.path))?.data, {
    panels: ["home"],
  });
  assert.deepEqual((await post("pinsUnpin", { panel: "home" }))?.data, {
    panels: [],
  });
  assert.equal(opened.size, 0);
  off();
  assert.deepEqual(
    seen.filter((e) => e.type === "pins.changed").map((e) => e.payload),
    [{ panels: ["home"] }, { panels: [] }],
  );
  const bad = await post("pinsPin", { panel: "../etc" });
  assert.deepEqual([bad?.code, bad?.params], [40001, { field: "panel" }]);
});

test("固定到桌面：主人直接关掉小窗口，也算放回去", () => {
  pins.pin("chat");
  opened.get("chat")?.();
  assert.deepEqual(pins.list(), { panels: [] });
});

test("灵动岛：取摆法、报鼠标进出切穿透、打开客户端；设置变了才推 island.changed", async () => {
  const layout = env(await call("GET", ROUTES.islandGetLayout.path));
  assert.equal(layout?.code, 0);
  assert.equal((layout?.data as { camera?: number } | undefined)?.camera, 188);
  const post = async (route: keyof typeof ROUTES, body?: unknown) =>
    env(
      await call(
        "POST",
        ROUTES[route].path,
        body === undefined ? {} : { body: JSON.stringify(body) },
      ),
    );
  assert.equal((await post("islandReportHover", { inside: true }))?.code, 0);
  assert.equal((await post("islandReportHover", { inside: false }))?.code, 0);
  const bad = await post("islandReportHover", { inside: "yes" });
  assert.deepEqual([bad?.code, bad?.params], [40001, { field: "inside" }]);
  assert.equal((await post("islandOpenClient"))?.code, 0);
  assert.equal((await post("islandCloseClient"))?.code, 0);
  assert.deepEqual(islandCalls.slice(-4), [
    "interactive true",
    "interactive false",
    "openClient",
    "closeClient",
  ]);

  const seen: ServerEvent[] = [];
  const off = events.subscribe((e) => seen.push(e));
  island.sync();
  islandSettings.cols = 5;
  island.sync();
  off();
  assert.equal(
    seen.filter((e) => e.type === "island.changed").length,
    1,
    "没变不推，变了推一次",
  );
  assert.match(islandCalls.at(-1) ?? "", /^bounds /);
});

test("摆法和编辑：存了推 placements.changed；外形不对 40001；进出编辑推 ui.editingChanged", async () => {
  const seen: ServerEvent[] = [];
  const off = events.subscribe((e) => seen.push(e));
  const get = async (place: string) =>
    env(await call("GET", `${ROUTES.placementsGet.path}?place=${place}`));
  assert.equal((await get("home"))?.data, null, "没存过是 null");
  assert.equal((await get("desk"))?.code, 40001);
  const items = [{ key: "m", widget: "system.media", x: 0, y: 0, w: 4, h: 2 }];
  const put = (body: unknown) =>
    call("PUT", ROUTES.placementsSave.path, { body: JSON.stringify(body) });
  assert.deepEqual(env(await put({ place: "island", items }))?.data, items);
  assert.deepEqual((await get("island"))?.data, items);
  assert.deepEqual(env(await put({ place: "island", items: "x" }))?.params, {
    field: "items",
  });
  const editing = (on: unknown) =>
    call("POST", ROUTES.uiSetEditing.path, {
      body: JSON.stringify({ editing: on }),
    });
  assert.deepEqual(env(await editing(true))?.data, { editing: true });
  assert.deepEqual(env(await editing(true))?.data, { editing: true });
  assert.equal(env(await editing("yes"))?.code, 40001);
  assert.deepEqual(env(await editing(false))?.data, { editing: false });
  off();
  assert.deepEqual(
    seen.map((e) => e.type),
    ["placements.changed", "ui.editingChanged", "ui.editingChanged"],
    "存一次推一次；同样的编辑状态不重复推",
  );
});

test("路由表里的每一条都挂上了（两条推送由 server 自己接）", () => {
  for (const [name, route] of Object.entries(ROUTES)) {
    if (name === "eventsStream" || name === "eventsSocket") continue;
    assert.ok("handler" in router.match(route.method, route.path), name);
  }
});

/** 开一条推送流，收到 n 条事件（不算 ping）或超时就停 */
async function stream(
  headers: Record<string, string> = {},
  want = 1,
  query = "",
): Promise<ServerEvent[]> {
  const controller = new AbortController();
  const res = await fetch(
    `http://127.0.0.1:${port}${ROUTES.eventsStream.path}${query}`,
    {
      headers: { Authorization: `Bearer ${TOKEN}`, ...headers },
      signal: controller.signal,
    },
  );
  assert.equal(res.status, 200);
  const got: ServerEvent[] = [];
  let buffer = "";
  const timer = setTimeout(() => controller.abort(), 2_000);
  try {
    for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
      const parsed = parseSse(buffer + Buffer.from(chunk).toString("utf8"));
      buffer = parsed.rest;
      got.push(...parsed.events);
      if (got.filter((e) => e.type !== "ping").length >= want) break;
    }
  } catch {
    // 超时被掐断：返回收到的
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  return got;
}

test("推送：连上先收到 ping，之后实时收到发出的事件", async () => {
  const pending = stream({}, 1);
  await new Promise((r) => setTimeout(r, 100));
  events.publish("ui.openSettings", { tab: "about" });
  const got = await pending;
  assert.equal(got[0]?.type, "ping");
  const ev = got.find((e) => e.type === "ui.openSettings");
  assert.deepEqual(ev?.payload, { tab: "about" });
});

test("推送：带 Last-Event-ID 重连，补发之后的事件", async () => {
  const a = events.publish("ui.resetDock");
  events.publish("ui.closeSettings");
  const got = await stream({ "Last-Event-ID": String(a.seq) }, 1);
  assert.deepEqual(
    got.filter((e) => e.type !== "ping").map((e) => e.type),
    ["ui.closeSettings"],
  );
});

test("推送：落后太多补不上，先发 reset", async () => {
  for (let i = 0; i < REPLAY_WINDOW + 5; i++) events.publish("ui.resetDock");
  const got = await stream({}, 1, "?since=1");
  assert.equal(got.find((e) => e.type !== "ping")?.type, "reset");
});

test("推送：没带令牌连不上", async () => {
  const res = await fetch(
    `http://127.0.0.1:${port}${ROUTES.eventsStream.path}`,
  );
  assert.equal(res.status, 401);
  assert.equal(readEnvelope(await res.json())?.code, 40100);
});

test("插件：列表真调得通；地址不合格回 40002，没装的回 40401", async () => {
  const list = await call("GET", ROUTES.pluginsList.path);
  assert.equal(env(list)?.code, 0);
  assert.deepEqual(env(list)?.data, { plugins: [] });
  const bad = await call("POST", ROUTES.pluginsInspect.path, {
    body: JSON.stringify({ source: "--upload-pack=x" }),
  });
  assert.equal(bad.status, 400);
  assert.equal(env(bad)?.code, 40002);
  const missing = await call("PUT", ROUTES.pluginsUpdate.path, {
    body: JSON.stringify({ id: "nope", enabled: false }),
  });
  assert.equal(missing.status, 404);
  assert.equal(env(missing)?.code, 40401);
});
