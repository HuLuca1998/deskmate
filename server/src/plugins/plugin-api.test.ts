import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readManifest } from "../contract/plugins/manifest.ts";
import { EventHub } from "../http/events-hub.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import { PluginState } from "../modules/plugins/state.ts";
import { JsonFile } from "../store/json-file.ts";
import { cspFor, servePluginFile } from "./files.ts";
import { handlePluginApi, hostAllowed } from "./plugin-api.ts";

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

function deps(fetchImpl?: typeof fetch) {
  const state = new PluginState(
    new JsonFile(undefined, "s"),
    new JsonFile(undefined, "d"),
    new EventHub(),
  );
  const failed: string[] = [];
  const service = {
    active: (id: string) =>
      id === "lyrics" ? { manifest, dir: "/tmp" } : undefined,
    setWidgetView: (id: string, widget: string, view: unknown) => {
      const entry = manifest.widgets.find((w) => w.id === widget);
      if (!entry || entry.page) throw new Error("not a data widget");
      state.setView(id, widget, view);
    },
    fail: (id: string, reason: string) => failed.push(`${id}: ${reason}`),
  } as unknown as PluginService;
  return { service, state, failed, ...(fetchImpl ? { fetch: fetchImpl } : {}) };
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

test("代发：没声明的地址不发；跳转到没声明的地址也不跟", async () => {
  const sent: string[] = [];
  const fake = (async (url: URL) => {
    sent.push(url.href);
    if (url.pathname === "/redirect") {
      return new Response(null, {
        status: 302,
        headers: { location: "https://evil.com/steal" },
      });
    }
    return new Response("hello", {
      status: 200,
      headers: { "set-cookie": "a=1", "x-y": "z" },
    });
  }) as unknown as typeof fetch;
  const d = deps(fake);
  let res = await handlePluginApi(
    post("fetch", { url: "https://example.com/" }),
    "lyrics",
    d,
  );
  assert.equal(await codeOf(res), 40301);
  assert.deepEqual(sent, [], "根本没发出去");
  res = await handlePluginApi(
    post("fetch", { url: "https://lrclib.net/redirect" }),
    "lyrics",
    d,
  );
  assert.equal(await codeOf(res), 40301);
  assert.deepEqual(sent, ["https://lrclib.net/redirect"], "跳转那一跳没发");
  res = await handlePluginApi(
    post("fetch", { url: "https://lrclib.net/ok" }),
    "lyrics",
    d,
  );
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
  res = await handlePluginApi(
    post("fetch", { url: "file:///etc/passwd" }),
    "lyrics",
    d,
  );
  assert.equal(await codeOf(res), 40301);
  res = await handlePluginApi(
    post("fetch", { url: "wss://ws.lrclib.net/" }),
    "lyrics",
    d,
  );
  assert.equal(await codeOf(res), 40301, "声明过的 ws 地址也不能拿来代发 http");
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

test("发文件：页面在 ui 目录、后台代码按清单路径；跳出插件目录的 404", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-files-"));
  fs.mkdirSync(path.join(dir, "dist", "ui"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "dist", "main.js"),
    "export const activate = () => {};",
  );
  fs.writeFileSync(path.join(dir, "dist", "ui", "index.html"), "<p>hi</p>");
  fs.writeFileSync(path.join(dir, "secret.txt"), "no");
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "outside-"));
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
  assert.equal(get("/dist/ui/index.html").status, 200);
  assert.ok(get("/dist/ui/index.html").headers.get("content-security-policy"));
  assert.equal(get("/index.html").status, 404, "页面地址要带上 ui 目录");
  assert.equal(get("/dist/main.js").status, 200);
  assert.equal(get("/dist/ui/key.js").status, 404, "符号链接指到外面");
  assert.equal(get("/../../secret.txt").status, 404);
  assert.equal(get("/%2e%2e/%2e%2e/secret.txt").status, 404);
  assert.equal(get("/nope.html").status, 404);
  assert.equal(get("/__deskmate/host.html").status, 200);
  assert.equal(get("/__deskmate/sdk.js").status, 200);
  const noMain = { ...manifest };
  delete noMain.main;
  assert.equal(
    servePluginFile(
      new URL("deskmate-plugin://lyrics/__deskmate/host.html"),
      noMain,
      dir,
    ).status,
    404,
  );
});

test("正在播放：没声明 media 的插件读不到、控制不了", async () => {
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
});
