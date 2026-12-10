import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { ROUTES } from "../contract/api/routes.ts";
import { SUBPROTOCOL } from "./event-socket.ts";
import { EventHub } from "./events-hub.ts";
import { Router } from "./router.ts";
import { createApiServer, listen } from "./server.ts";

/**
 * 服务自己发界面（adr-024 §4）：开了 web 才发；页面不用令牌，接口照样要；推送多认一个同源的页面。
 * 两个服务对着测：一个开了 web，一个没开（正式客户端的样子）。
 */
const TOKEN = "t".repeat(32);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "web-server-"));
fs.writeFileSync(
  path.join(dir, "index.html"),
  "<!doctype html><title>ok</title>",
);
const servers: http.Server[] = [];
let web = 0;
let plain = 0;

before(async () => {
  const make = (withWeb: boolean) => {
    const server = createApiServer({
      token: TOKEN,
      router: new Router(),
      events: new EventHub(),
      ...(withWeb ? { web: { dir } } : {}),
    });
    servers.push(server);
    return listen(server);
  };
  web = await make(true);
  plain = await make(false);
});
after(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

const get = (port: number, pathname: string) =>
  fetch(`http://127.0.0.1:${port}${pathname}`).then(async (r) => ({
    status: r.status,
    text: await r.text(),
  }));

/** 手发一个带 Origin 的升级请求，回应答的状态码（101 就是连上了） */
function upgrade(port: number, origin: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: "127.0.0.1",
      port,
      path: ROUTES.eventsSocket.path,
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: origin,
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Protocol": `${SUBPROTOCOL}, ${TOKEN}`,
      },
    });
    req.on("upgrade", (_res, socket) => {
      socket.destroy();
      resolve(101);
    });
    req.on("response", (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end();
  });
}

test("开了 web：页面不用令牌就发；接口照样要令牌", async () => {
  const page = await get(web, "/");
  assert.equal(page.status, 200);
  assert.match(page.text, /<title>ok<\/title>/);
  assert.equal((await get(web, ROUTES.appGetInfo.path)).status, 401);
  // 目录里没有的文件落回接口那条路：没令牌 401，不是把目录结构露出来
  assert.equal((await get(web, "/nope.js")).status, 401);
});

test("没开 web（正式客户端）：页面不发", async () => {
  assert.equal((await get(plain, "/")).status, 401);
});

test("推送：开了 web 才认同源的页面；别的网页、别的端口都不认", async () => {
  assert.equal(await upgrade(web, `http://127.0.0.1:${web}`), 101);
  assert.equal(await upgrade(web, `http://127.0.0.1:${plain}`), 403);
  assert.equal(await upgrade(web, "https://evil.example"), 403);
  assert.equal(await upgrade(web, `http://localhost:${web}`), 403);
  assert.equal(await upgrade(plain, `http://127.0.0.1:${plain}`), 403);
  assert.equal(await upgrade(plain, "file://"), 101);
});
