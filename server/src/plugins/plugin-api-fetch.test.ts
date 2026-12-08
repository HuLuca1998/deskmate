import assert from "node:assert/strict";
import { test } from "node:test";
import { handlePluginApi, hostAllowed, isLiteralLocal } from "./plugin-api.ts";
import { codeOf, deps, post } from "./plugin-api-fixture.ts";
import {
  BlockedAddressError,
  type SafeReply,
  type safeRequest,
  TooLargeError,
} from "./safe-http.ts";

test("地址表：协议、主机、端口都要对上；*. 只配子域", () => {
  const hosts = [
    "https://lrclib.net",
    "https://*.126.net",
    "http://127.0.0.1:3940",
  ];
  assert.ok(hostAllowed(hosts, new URL("https://lrclib.net/api/get")));
  assert.ok(!hostAllowed(hosts, new URL("http://lrclib.net/")), "协议不同");
  assert.ok(
    !hostAllowed(hosts, new URL("https://lrclib.net:8443/")),
    "端口不同",
  );
  assert.ok(!hostAllowed(hosts, new URL("https://evil-lrclib.net/")));
  assert.ok(!hostAllowed(hosts, new URL("https://lrclib.net.evil.com/")));
  assert.ok(hostAllowed(hosts, new URL("https://p1.music.126.net/x.jpg")));
  assert.ok(!hostAllowed(hosts, new URL("https://126.net/")), "*. 不配本身");
  assert.ok(hostAllowed(hosts, new URL("http://127.0.0.1:3940/ws")));
  assert.ok(!hostAllowed(hosts, new URL("http://127.0.0.1/")));
});

test("代发：没声明的地址不发；跳转到没声明的地址也不跟；303 改成 GET", async () => {
  const sent: string[] = [];
  const fake: typeof safeRequest = async (
    url,
    req,
    opts,
  ): Promise<SafeReply> => {
    sent.push(
      `${req.method} ${url.href}${opts.allowPrivate ? " private" : ""}`,
    );
    if (url.pathname === "/redirect")
      return {
        status: 302,
        headers: {},
        body: "",
        location: "https://evil.com/steal",
      };
    if (url.pathname === "/see-other")
      return { status: 303, headers: {}, body: "", location: "/ok" };
    return {
      status: 200,
      headers: { "set-cookie": "a=1", "x-y": "z" },
      body: "hello",
    };
  };
  const d = deps(fake);
  const run = (body: unknown) =>
    handlePluginApi(post("fetch", body), "lyrics", d);
  assert.equal(await codeOf(await run({ url: "https://example.com/" })), 40301);
  assert.deepEqual(sent, [], "根本没发出去");
  assert.equal(
    await codeOf(await run({ url: "https://lrclib.net/redirect" })),
    40301,
  );
  assert.deepEqual(sent, ["GET https://lrclib.net/redirect"], "跳转那一跳没发");
  const res = await run({ url: "https://lrclib.net/ok" });
  const env = (await res.json()) as {
    code: number;
    data: { status: number; body: string; headers: Record<string, string> };
  };
  assert.equal(env.code, 0);
  assert.equal(env.data.body, "hello");
  assert.equal(
    env.data.headers["set-cookie"],
    undefined,
    "对方种的 cookie 不交给插件",
  );
  assert.equal(env.data.headers["x-y"], "z");
  sent.length = 0;
  await run({ url: "https://lrclib.net/see-other", method: "POST", body: "x" });
  assert.deepEqual(sent, [
    "POST https://lrclib.net/see-other",
    "GET https://lrclib.net/ok",
  ]);
  assert.equal(await codeOf(await run({ url: "file:///etc/passwd" })), 40301);
  assert.equal(
    await codeOf(await run({ url: "wss://ws.lrclib.net/" })),
    40301,
    "声明过的 ws 地址也不能拿来代发 http",
  );
  assert.equal(
    await codeOf(
      await run({
        url: "https://lrclib.net/",
        headers: { "x-a": "1\r\nx-b: 2" },
      }),
    ),
    0,
  );
});

test("代发：网络边界和大小上限的错误翻成插件看得懂的码", async () => {
  const blocked = deps(async () => {
    throw new BlockedAddressError("private");
  });
  assert.equal(
    await codeOf(
      await handlePluginApi(
        post("fetch", { url: "https://lrclib.net/" }),
        "lyrics",
        blocked,
      ),
    ),
    40301,
  );
  const big = deps(async () => {
    throw new TooLargeError("big");
  });
  assert.equal(
    await codeOf(
      await handlePluginApi(
        post("fetch", { url: "https://lrclib.net/" }),
        "lyrics",
        big,
      ),
    ),
    41300,
  );
});

test("只有清单里写的就是字面的本机地址才放行内网", () => {
  assert.ok(isLiteralLocal("http://127.0.0.1:3940"));
  assert.ok(isLiteralLocal("http://localhost:8080"));
  assert.ok(!isLiteralLocal("https://lrclib.net"));
  assert.ok(!isLiteralLocal("https://127.0.0.1.evil.com"));
});

test("代发：host、content-length 这类由宿主定的头插件设了也不带出去，别的头照带", async () => {
  let seen: Record<string, string> = {};
  const fake: typeof safeRequest = async (_url, req): Promise<SafeReply> => {
    seen = req.headers;
    return { status: 200, headers: {}, body: "" };
  };
  const res = await handlePluginApi(
    post("fetch", {
      url: "https://lrclib.net/ok",
      headers: {
        Host: "evil.com",
        "Content-Length": "999",
        "transfer-encoding": "chunked",
        Connection: "upgrade",
        Upgrade: "websocket",
        "X-Token": "t",
      },
    }),
    "lyrics",
    deps(fake),
  );
  assert.equal(await codeOf(res), 0);
  assert.deepEqual(seen, { "x-token": "t" });
});
