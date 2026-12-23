import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { after, before, test } from "node:test";
import { readEvent, type ServerEvent } from "../contract/api/events.ts";
import { ROUTES } from "../contract/api/routes.ts";
import { SUBPROTOCOL } from "./event-socket.ts";
import { EventHub } from "./events-hub.ts";
import { Router } from "./router.ts";
import { createApiServer, listen } from "./server.ts";

/**
 * 推送的 WebSocket：起一个真的本机服务，用 Node 自带的 WebSocket 客户端连（和窗口里浏览器的那个是同一套协议）。
 * 拒绝的几种用 node:http 手发升级请求，好带上浏览器才会带的 Origin、假的 Host。
 */
const TOKEN = "s".repeat(32);
const events = new EventHub();
let server: http.Server;
let port = 0;

before(async () => {
  server = createApiServer({
    token: TOKEN,
    router: new Router(),
    events,
    pingMs: 200,
  });
  port = await listen(server);
});
after(() => {
  server.closeAllConnections();
  server.close();
});

/** 连上，收 n 条不是 ping 的事件（或 2 秒超时） */
function collect(
  query = "",
  want = 1,
  onOpen?: () => void,
): Promise<ServerEvent[]> {
  return new Promise((resolve) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}${ROUTES.eventsSocket.path}${query}`,
      [SUBPROTOCOL, TOKEN],
    );
    const got: ServerEvent[] = [];
    const done = () => {
      clearTimeout(timer);
      ws.close();
      resolve(got);
    };
    const timer = setTimeout(done, 2000);
    ws.onopen = () => onOpen?.();
    ws.onmessage = (m) => {
      const event = readEvent(JSON.parse(String(m.data)));
      if (event) got.push(event);
      if (got.filter((e) => e.type !== "ping").length >= want) done();
    };
    ws.onerror = done;
  });
}

test("连上先收到 ping，之后实时收到发出的事件；应答选的子协议是 deskmate", async () => {
  const got = await collect("", 1, () =>
    setTimeout(() => events.publish("ui.openSettings", { tab: "about" }), 50),
  );
  assert.equal(got[0]?.type, "ping");
  assert.deepEqual(got.find((e) => e.type === "ui.openSettings")?.payload, {
    tab: "about",
  });
});

test("带 since 重连：补发之后的事件", async () => {
  const a = events.publish("ui.resetDock");
  events.publish("ui.closeSettings");
  const got = await collect(`?since=${a.seq}`);
  assert.deepEqual(
    got.filter((e) => e.type !== "ping").map((e) => e.type),
    ["ui.closeSettings"],
  );
});

/** 手发一个升级请求，回应答的状态码（101 就是连上了） */
function upgrade(headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: "127.0.0.1",
      port,
      path: ROUTES.eventsSocket.path,
      headers: {
        Host: `127.0.0.1:${port}`,
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Protocol": `${SUBPROTOCOL}, ${TOKEN}`,
        ...headers,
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

test("拒绝：令牌不对 401，Host 不是本机 403，别的网页来的（Origin 不是 file://）403；app 的页面能连", async () => {
  assert.equal(await upgrade({}), 101);
  assert.equal(await upgrade({ Origin: "file://" }), 101);
  assert.equal(
    await upgrade({ "Sec-WebSocket-Protocol": `${SUBPROTOCOL}, wrong-token` }),
    401,
  );
  assert.equal(await upgrade({ Host: `evil.example:${port}` }), 403);
  assert.equal(await upgrade({ Origin: "https://evil.example" }), 403);
});

test("升级请求的地址解析不了（//、不成形的）：回 400，主进程不抛未捕获异常，之后照常能连", async () => {
  const raw = (target: string) =>
    new Promise<string>((resolve, reject) => {
      const socket = net.connect(port, "127.0.0.1", () => {
        socket.write(
          `GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`,
        );
      });
      let got = "";
      socket.on("data", (c) => {
        got += c;
      });
      socket.on("close", () => resolve(got.split("\r\n")[0] ?? ""));
      socket.on("error", reject);
    });
  assert.match(await raw("//"), /400/);
  assert.match(await raw("http://[::"), /400/);
  assert.equal(await upgrade({}), 101);
});
