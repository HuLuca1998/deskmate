import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { readEnvelope } from "../../contract/api/envelope.ts";
import { ROUTES } from "../../contract/api/routes.ts";
import { EventHub } from "../../http/events-hub.ts";
import { Router } from "../../http/router.ts";
import { createApiServer, listen } from "../../http/server.ts";
import { createDeskmateHome, ensureHomeDirs } from "../../store/home.ts";
import { PluginState } from "../plugins/state.ts";
import { storageApi } from "./api.ts";
import { StorageService } from "./service.ts";

const TOKEN = "storage-http-test-token-1234";
const events = new EventHub();
const home = createDeskmateHome(
  fs.mkdtempSync(path.join(os.tmpdir(), "storage-http-")),
);
ensureHomeDirs(home);
const opened: string[] = [];
const pluginState = new PluginState(
  { stateDir: home.pluginsStateDir, cacheDir: home.pluginsCacheDir },
  events,
);
const storage = new StorageService({
  home,
  displayHomeDir: home.root,
  pluginState,
  events,
  openDir: (dir) => {
    opened.push(dir);
    return undefined;
  },
});

const router = new Router();
router.addAll(storageApi(storage));

let server: http.Server;
let port = 0;

before(async () => {
  server = createApiServer({ token: TOKEN, router, events, pingMs: 200 });
  port = await listen(server);
});
after(() => {
  server.closeAllConnections();
  server.close();
});

function call(
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; json: unknown }> {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path: url,
        headers: {
          Authorization: `Bearer ${TOKEN}`,
          ...(payload === undefined
            ? {}
            : { "Content-Type": "application/json" }),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({ status: res.statusCode ?? 0, json: JSON.parse(text) });
        });
      },
    );
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

test("storage HTTP 接口：查占用、清理缓存、访达打开与非法入参回 40001", async () => {
  pluginState.patchCache("lyrics", "song-1", { text: "晴天" });
  const sum = await call("GET", ROUTES.storageGetSummary.path);
  const sumEnv = readEnvelope(sum.json);
  assert.equal(sum.status, 200);
  assert.equal(sumEnv?.code, 0);
  const data = sumEnv?.data as { homeDir: string; totalCacheBytes: number };
  assert.equal(data.homeDir, home.root);
  assert.ok(data.totalCacheBytes > 0);

  const openRes = await call("POST", ROUTES.storageOpenPath.path, {
    target: "home",
  });
  assert.equal(openRes.status, 200);
  assert.equal(readEnvelope(openRes.json)?.code, 0);
  assert.equal(opened.at(-1), home.root);

  const clearRes = await call("POST", ROUTES.storageClearCache.path, {
    scope: "plugin",
    pluginId: "lyrics",
  });
  const clearEnv = readEnvelope(clearRes.json);
  assert.equal(clearRes.status, 200);
  assert.equal(
    (clearEnv?.data as { totalCacheBytes?: number } | undefined)
      ?.totalCacheBytes,
    0,
  );

  const badScope = await call("POST", ROUTES.storageClearCache.path, {
    scope: "plugin",
    pluginId: "../etc",
  });
  assert.equal(badScope.status, 400);
  assert.equal(readEnvelope(badScope.json)?.code, 40001);

  const badTarget = await call("POST", ROUTES.storageOpenPath.path, {
    target: "arbitrary",
  });
  assert.equal(badTarget.status, 400);
  assert.equal(readEnvelope(badTarget.json)?.code, 40001);
});
