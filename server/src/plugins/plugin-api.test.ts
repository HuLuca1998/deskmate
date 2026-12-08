import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readManifest } from "../contract/plugins/manifest.ts";
import { EventHub } from "../http/events-hub.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import { PluginState } from "../modules/plugins/state.ts";
import { cspFor, servePluginFile } from "./files.ts";
import {
  closePluginStreams,
  handlePluginApi,
  hostAllowed,
  isLiteralLocal,
  takeToken,
} from "./plugin-api.ts";
import {
  BlockedAddressError,
  type SafeReply,
  type safeRequest,
  TooLargeError,
} from "./safe-http.ts";

const parsed = readManifest({
  id: "lyrics",
  name: "歌词",
  description: "d",
  version: "0.1.0",
  engines: { deskmate: "^1.0" },
  main: "dist/main.js",
  ui: "dist/ui",
  permissions: {
    hosts: ["https://lrclib.net", "https://*.126.net", "wss://ws.lrclib.net"],
  },
  contributes: {
    widgets: [
      { id: "two", title: "两行", description: "d", sizes: [[4, 2]] },
      {
        id: "page",
        title: "页",
        description: "d",
        sizes: [[2, 2]],
        page: "w.html",
      },
    ],
  },
});
assert.ok(parsed.ok);
const manifest = parsed.manifest;

function deps(requestImpl?: typeof safeRequest) {
  const state = new PluginState({}, new EventHub());
  const failed: string[] = [];
  const service = {
    active: (id: string) =>
      id === "lyrics" ? { manifest, dir: "/tmp" } : undefined,
    setWidgetView: (id: string, widget: string, view: unknown) => {
      const entry = manifest.widgets.find((w) => w.id === widget);
      if (!entry || entry.page) throw new Error("not a data widget");
      state.setView(id, widget, view);
    },
    reportError: (id: string, reason: string) =>
      failed.push(`${id}: ${reason}`),
  } as unknown as PluginService;
  return {
    service,
    state,
    failed,
    ...(requestImpl ? { request: requestImpl } : {}),
  };
}

const post = (action: string, body: unknown, type = "application/json") =>
  new Request(`deskmate-plugin://lyrics/__api/v1/${action}`, {
    method: "POST",
    headers: { "content-type": type },
    body: JSON.stringify(body),
  });

async function codeOf(res: Response): Promise<number> {
  return ((await res.json()) as { code: number }).code;
}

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

test("限频：一下子能用 60 次，之后按每秒 20 次补", () => {
  const t0 = 1_000_000;
  let ok = 0;
  for (let i = 0; i < 100; i++) if (takeToken("burst-test", t0)) ok++;
  assert.equal(ok, 60);
  assert.ok(!takeToken("burst-test", t0));
  assert.ok(takeToken("burst-test", t0 + 100), "过 0.1 秒补了 2 次");
  assert.ok(takeToken("burst-test", t0 + 100));
  assert.ok(!takeToken("burst-test", t0 + 100));
});

test("插件停了：它开着的推送流被关掉", { timeout: 2000 }, async () => {
  const d = deps();
  const res = await handlePluginApi(
    new Request("deskmate-plugin://lyrics/__api/v1/events"),
    "lyrics",
    d,
  );
  const reader = res.body?.getReader();
  assert.ok(reader);
  const first = await reader.read();
  assert.match(new TextDecoder().decode(first.value), /ping/);
  closePluginStreams("lyrics");
  const next = await reader.read();
  assert.equal(next.done, true);
});
test("改东西的请求要 JSON；没装或没开的插件一律 404；不认识的动作 404", async () => {
  const d = deps();
  assert.equal(
    await codeOf(
      await handlePluginApi(
        post("saveData", { data: {} }, "text/plain"),
        "lyrics",
        d,
      ),
    ),
    40000,
  );
  assert.equal(
    await codeOf(
      await handlePluginApi(post("saveData", { data: {} }), "other", d),
    ),
    40401,
  );
  assert.equal(
    await codeOf(
      await handlePluginApi(post("deleteEverything", {}), "lyrics", d),
    ),
    40400,
  );
  const ctx = await handlePluginApi(
    new Request("deskmate-plugin://lyrics/__api/v1/getContext"),
    "lyrics",
    d,
  );
  assert.equal(
    ((await ctx.json()) as { data: { id: string } }).data.id,
    "lyrics",
  );
});

test("组件内容：数据组件收下并推送；页面组件不收；起不来时报上来", async () => {
  const d = deps();
  const ok = await handlePluginApi(
    post("updateWidget", {
      widget: "two",
      view: { shape: "heading", title: "x" },
    }),
    "lyrics",
    d,
  );
  assert.equal(await codeOf(ok), 0);
  assert.deepEqual(Object.keys(d.state.listViews().views), ["lyrics.two"]);
  const page = await handlePluginApi(
    post("updateWidget", { widget: "page", view: { shape: "heading" } }),
    "lyrics",
    d,
  );
  assert.notEqual(await codeOf(page), 0);
  await handlePluginApi(post("reportError", { message: "boom" }), "lyrics", d);
  assert.deepEqual(d.failed, ["lyrics: boom"]);
});

test("CSP：只放自己和声明的地址，不许嵌别人、不许提交表单", () => {
  const csp = cspFor(manifest);
  assert.match(
    csp,
    /connect-src 'self' https:\/\/lrclib\.net https:\/\/\*\.126\.net/,
  );
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /frame-src 'none'/);
  assert.match(csp, /form-action 'none'/);
  assert.doesNotMatch(csp, /unsafe-eval/);
});

test("发文件：页面在 ui 目录、后台代码按清单路径；跳出插件目录的 404", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-files-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "dist", "ui"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "dist", "main.js"),
    "export const activate = () => {};",
  );
  fs.writeFileSync(path.join(dir, "dist", "ui", "index.html"), "<p>hi</p>");
  fs.writeFileSync(path.join(dir, "secret.txt"), "no");
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "outside-"));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, "id_rsa.js"), "private");
  fs.symlinkSync(
    path.join(outside, "id_rsa.js"),
    path.join(dir, "dist", "ui", "key.js"),
  );
  const get = (p: string) =>
    servePluginFile(
      new URL(`deskmate-plugin://lyrics${p}`),
      manifest,
      dir,
      () => "sdk",
    );
  assert.equal((await get("/dist/ui/index.html")).status, 200);
  assert.ok(
    (await get("/dist/ui/index.html")).headers.get("content-security-policy"),
  );
  assert.equal(
    (await get("/index.html")).status,
    404,
    "页面地址要带上 ui 目录",
  );
  assert.equal((await get("/dist/main.js")).status, 200);
  assert.equal((await get("/dist/ui/key.js")).status, 404, "符号链接指到外面");
  assert.equal((await get("/../../secret.txt")).status, 404);
  assert.equal((await get("/%2e%2e/%2e%2e/secret.txt")).status, 404);
  assert.equal((await get("/nope.html")).status, 404);
  assert.equal((await get("/__deskmate/host.html")).status, 200);
  assert.equal((await get("/__deskmate/sdk.js")).status, 200);
  const noMain = { ...manifest };
  delete noMain.main;
  assert.equal(
    (
      await servePluginFile(
        new URL("deskmate-plugin://lyrics/__deskmate/host.html"),
        noMain,
        dir,
      )
    ).status,
    404,
  );
});

test("正在播放：没声明 media 的插件读不到、控制不了；声明了但本机不可用时报 50301", async () => {
  const d = deps();
  const get = await handlePluginApi(
    new Request("deskmate-plugin://lyrics/__api/v1/getMedia"),
    "lyrics",
    d,
  );
  assert.equal(await codeOf(get), 40302);
  const ctl = await handlePluginApi(
    post("controlMedia", { action: "next" }),
    "lyrics",
    d,
  );
  assert.equal(await codeOf(ctl), 40302);

  // 声明了 media 权限、但 MediaService 不可用（比如缺 media-control）：getMedia 也该回 50301
  const mediaManifest = {
    ...manifest,
    permissions: { ...manifest.permissions, media: true },
  };
  const unavailableDeps = {
    ...d,
    service: {
      ...d.service,
      active: (id: string) =>
        id === "lyrics" ? { manifest: mediaManifest, dir: "/tmp" } : undefined,
    } as unknown as PluginService,
    media: {
      state: () => ({ available: false, nowPlaying: null }),
    } as unknown as NonNullable<Parameters<typeof handlePluginApi>[2]["media"]>,
  };
  const unavail = await handlePluginApi(
    new Request("deskmate-plugin://lyrics/__api/v1/getMedia"),
    "lyrics",
    unavailableDeps,
  );
  assert.equal(await codeOf(unavail), 50301);

  const availDeps = {
    ...unavailableDeps,
    media: {
      state: () => ({ available: true, nowPlaying: null }),
    } as unknown as NonNullable<Parameters<typeof handlePluginApi>[2]["media"]>,
  };
  const avail = await handlePluginApi(
    new Request("deskmate-plugin://lyrics/__api/v1/getMedia"),
    "lyrics",
    availDeps,
  );
  assert.equal(await codeOf(avail), 0);
});

test("数据按键读写：只动一个键，别的键不变；null 删掉", async () => {
  const d = deps();
  const call = (action: string, body: unknown) =>
    handlePluginApi(post(action, body), "lyrics", d);
  await call("saveData", { data: { lyrics: { a: 1 }, offsets: { a: 0 } } });
  await call("patchData", { key: "offsets", value: { a: 200 } });
  assert.deepEqual(d.state.data("lyrics"), {
    lyrics: { a: 1 },
    offsets: { a: 200 },
  });
  const one = await handlePluginApi(
    new Request("deskmate-plugin://lyrics/__api/v1/getData?key=offsets"),
    "lyrics",
    d,
  );
  assert.deepEqual(((await one.json()) as { data: unknown }).data, { a: 200 });
  // 不是自己的键：回 null，不回原型上的东西
  for (const key of ["constructor", "__proto__", "nope"]) {
    const res = await handlePluginApi(
      new Request(`deskmate-plugin://lyrics/__api/v1/getData?key=${key}`),
      "lyrics",
      d,
    );
    assert.equal(((await res.json()) as { data: unknown }).data, null, key);
  }
  await call("patchData", { key: "lyrics", value: null });
  assert.deepEqual(d.state.data("lyrics"), { offsets: { a: 200 } });
  assert.equal(
    await codeOf(await call("patchData", { key: "../x", value: 1 })),
    40001,
  );
});

test("插件隔离缓存 ctx.cache：按键读写、清空后不动 data 并推 cache.cleared", async () => {
  const d = deps();
  const events: string[] = [];
  d.state.subscribe("lyrics", (e) => events.push(e.type));
  const call = (action: string, body: unknown) =>
    handlePluginApi(post(action, body), "lyrics", d);

  await call("saveData", { data: { offset: 200 } });
  await call("patchCache", {
    key: "netease:song-1",
    value: { lines: ["晴天"] },
  });
  const got = await handlePluginApi(
    new Request(
      "deskmate-plugin://lyrics/__api/v1/getCache?key=netease%3Asong-1",
    ),
    "lyrics",
    d,
  );
  assert.deepEqual(((await got.json()) as { data: unknown }).data, {
    lines: ["晴天"],
  });
  assert.equal(
    await codeOf(await call("patchCache", { key: "../bad", value: 1 })),
    40001,
  );

  await call("clearCache", {});
  assert.deepEqual(d.state.cache("lyrics"), {});
  assert.deepEqual(
    d.state.data("lyrics"),
    { offset: 200 },
    "清缓存不动持久数据",
  );
  assert.ok(events.includes("cache.cleared"));
});

test("工具调用只给 main，两个 page 和非法 role 都收不到", {
  timeout: 2000,
}, async (t) => {
  const { PluginToolHub } = await import("../mcp/plugin-tools.ts");
  const tools = new PluginToolHub(() => {});
  const d = deps();
  const m = {
    ...manifest,
    permissions: { ...manifest.permissions, tools: true },
  };
  const service = {
    active: () => ({ manifest: m, dir: "/tmp" }),
  } as unknown as PluginService;
  const readers = [];
  t.after(() => {
    closePluginStreams("lyrics");
    tools.clear("lyrics");
  });
  for (const role of ["main", "page", "page", "bad"]) {
    const res = await handlePluginApi(
      new Request(`deskmate-plugin://lyrics/__api/v1/events?role=${role}`),
      "lyrics",
      { ...d, service, tools },
    );
    const reader = res.body?.getReader();
    assert.ok(reader);
    await reader.read();
    readers.push(reader);
  }
  const call = tools.call("lyrics", "hello", {});
  closePluginStreams("lyrics");
  const main = readers[0];
  assert.ok(main);
  const first = await main.read();
  assert.equal(first.done, false, "main 必须收到工具事件");
  const text = new TextDecoder().decode(first.value);
  assert.match(text, /event: tool.call/);
  const ev = JSON.parse(text.split("data: ")[1] ?? "{}");
  tools.answer("lyrics", { callId: ev.callId, result: { content: [] } });
  await call;
  closePluginStreams("lyrics");
  for (const reader of readers.slice(1))
    assert.equal((await reader.read()).done, true);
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
