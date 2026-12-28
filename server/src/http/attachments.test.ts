import assert from "node:assert/strict";
import fs from "node:fs";
import type http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { readEnvelope } from "../contract/api/envelope.ts";
import { ROUTES } from "../contract/api/routes.ts";
import { testCore } from "../testing/core.ts";
import { mountAll } from "./mount.ts";
import { createApiServer, listen } from "./server.ts";

/**
 * 附件（adr-033）：真起服务，传一张图和一段文字、取回来、带着发一句话，看假 agent 收到的内容块；
 * 再看 @ 引用、坏的请求、删对话连附件一起删。
 */
const TOKEN = "a".repeat(32);
const home = fs.mkdtempSync(path.join(os.tmpdir(), "deskmate-attach-test-"));
const project = path.join(home, "proj");
fs.mkdirSync(path.join(project, "src", "chat"), { recursive: true });
fs.writeFileSync(
  path.join(project, "src", "chat", "composer.tsx"),
  "export {}\n",
);
fs.writeFileSync(path.join(project, "README.md"), "# hi\n");

const core = await testCore({ homeDir: path.join(home, "home") });
let server: http.Server;
let base = "";
before(async () => {
  server = createApiServer({
    token: TOKEN,
    router: mountAll(core.services),
    events: core.events,
  });
  base = `http://127.0.0.1:${await listen(server)}`;
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await core.dispose();
  fs.rmSync(home, { recursive: true, force: true });
});

const auth = { Authorization: `Bearer ${TOKEN}` };
/** 拆信封：外形不对直接让测试失败 */
function env(json: unknown) {
  const e = readEnvelope(json);
  assert.ok(e, "回的是信封");
  return e;
}
async function api(
  route: keyof typeof ROUTES,
  opts: { query?: Record<string, string>; json?: unknown } = {},
) {
  const r = ROUTES[route];
  const qs = opts.query ? `?${new URLSearchParams(opts.query)}` : "";
  const res = await fetch(`${base}${r.path}${qs}`, {
    method: r.method,
    headers: {
      ...auth,
      ...(opts.json === undefined
        ? {}
        : { "Content-Type": "application/json" }),
    },
    ...(opts.json === undefined ? {} : { body: JSON.stringify(opts.json) }),
  });
  return env(await res.json());
}
async function upload(
  id: string,
  name: string,
  kind: string,
  body: Uint8Array | string,
  type: string,
) {
  const qs = new URLSearchParams({ id, name, kind });
  const res = await fetch(`${base}${ROUTES.sessionsUploadFile.path}?${qs}`, {
    method: "POST",
    headers: { ...auth, "Content-Type": type },
    body,
  });
  return env(await res.json());
}

/** 1×1 的 png 文件头就够认了 */
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4,
]);

async function newSession(): Promise<string> {
  const p = await api("projectsAdd", { json: { path: project } });
  const pid = (p.data as { project: { id: string } }).project.id;
  const s = await api("sessionsCreate", {
    json: { projectId: pid, agent: "codex" },
  });
  return (s.data as { id: string }).id;
}
async function reply(id: string): Promise<string> {
  for (let i = 0; i < 100; i++) {
    const d = await api("sessionsGet", { query: { id } });
    const events = (d.data as { events: { type: string; text?: string }[] })
      .events;
    const got = events
      .filter((e) => e.type === "text")
      .map((e) => e.text)
      .join("");
    if (got.startsWith("BLOCKS") && events.some((e) => e.type === "turnEnd"))
      return got;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error("agent 没回话");
}

test("传图、传文字、取回、带着发一句话：agent 收到文字、图片、内嵌全文和 @ 引用", async () => {
  const id = await newSession();
  const img = await upload(id, "截图.png", "image", PNG, "image/png");
  assert.equal(img.code, 0);
  const a = img.data as {
    kind: string;
    stored: string;
    mime: string;
    size: number;
  };
  assert.equal(a.kind, "image");
  assert.equal(a.mime, "image/png");
  assert.match(a.stored, /^[0-9a-f]{32}\.png$/);
  // 同一张图再传一次：同一个文件名，只存一份
  const again = await upload(id, "又一张.png", "image", PNG, "image/png");
  assert.equal((again.data as { stored: string }).stored, a.stored);
  // 说是图片、其实不是：当文件
  const fake = await upload(id, "x.png", "image", "not an image", "image/png");
  assert.equal((fake.data as { kind: string }).kind, "file");
  assert.equal(
    (fake.data as { mime?: string }).mime,
    undefined,
    "没验过的图片类型不留",
  );

  const txt = await upload(
    id,
    "粘贴的文字",
    "text",
    "line1\nline2\nline3",
    "text/plain",
  );
  const t = txt.data as { kind: string; lines: number };
  assert.equal(t.kind, "text");
  assert.equal(t.lines, 3);

  const got = await fetch(
    `${base}${ROUTES.sessionsGetFile.path}?id=${id}&file=${a.stored}`,
    { headers: auth },
  );
  assert.equal(got.status, 200);
  assert.equal(got.headers.get("content-type"), "image/png");
  assert.deepEqual(new Uint8Array(await got.arrayBuffer()), PNG);

  const sent = await api("sessionsSendPrompt", {
    json: {
      id,
      text: "blocks @src/chat/composer.tsx @nope.ts",
      files: [img.data, txt.data],
    },
  });
  assert.equal(sent.code, 0);
  assert.equal(
    await reply(id),
    "BLOCKS text image link:截图.png resource link:src/chat/composer.tsx",
  );
  const d = await api("sessionsGet", { query: { id } });
  const user = (
    d.data as {
      events: { type: string; files?: unknown[]; refs?: unknown[] }[];
    }
  ).events.find((e) => e.type === "user");
  assert.equal(user?.files?.length, 2);
  assert.deepEqual(user?.refs, [{ path: "src/chat/composer.tsx" }]);
});

test("只带附件不说话也能发；@ 列表按名字排；坏的请求逐项回 40001，附件不在回 40411", async () => {
  const id = await newSession();
  const img = await upload(id, "a.png", "image", PNG, "image/png");
  assert.equal(
    (
      await api("sessionsSendPrompt", {
        json: { id, text: "", files: [img.data] },
      })
    )?.code,
    0,
  );
  assert.equal(await reply(id), "BLOCKS image link:a.png");

  const hits = await api("sessionsListFiles", { query: { id, q: "compo" } });
  assert.deepEqual((hits.data as { path: string }[])[0], {
    path: "src/chat/composer.tsx",
  });
  const inside = await api("sessionsListFiles", { query: { id, q: "src/" } });
  assert.deepEqual(inside.data, [{ path: "src/chat/", dir: true }]);

  assert.equal(
    (await upload(id, "../x.png", "image", PNG, "image/png")).params?.field,
    "name",
  );
  assert.equal(
    (await upload(id, "x.png", "folder", PNG, "image/png")).params?.field,
    "kind",
  );
  assert.equal(
    (await api("sessionsSendPrompt", { json: { id, text: "" } })).params?.field,
    "text",
  );
  const forged = {
    kind: "image",
    name: "x.png",
    stored: `${"0".repeat(32)}.png`,
  };
  // 附件不在：说的是附件（40411），不是「没有这个接口」（40400）
  const gone = await api("sessionsSendPrompt", {
    json: { id, text: "hi", files: [forged] },
  });
  assert.deepEqual(
    [gone.code, gone.msg],
    [40411, "err.chat.attachmentNotFound"],
  );
  const missing = await fetch(
    `${base}${ROUTES.sessionsGetFile.path}?id=${id}&file=${forged.stored}`,
    { headers: auth },
  );
  assert.equal(missing.status, 404);
  const said = env(await missing.json());
  assert.deepEqual(
    [said.code, said.msg],
    [40411, "err.chat.attachmentNotFound"],
  );
  const bad = await fetch(
    `${base}${ROUTES.sessionsGetFile.path}?id=${id}&file=../../etc.png`,
    { headers: auth },
  );
  assert.equal(env(await bad.json()).params?.field, "file");
});

test("引导：带着附件送进正在跑的这一轮，记成带 steer 的一句；坏的请求照样回错", async () => {
  const id = await newSession();
  const img = await upload(id, "b.png", "image", PNG, "image/png");
  type Ev = { type: string; text?: string; steer?: boolean; files?: unknown[] };
  const events = async () =>
    ((await api("sessionsGet", { query: { id } })).data as { events: Ev[] })
      .events;
  const seen = async (hit: (e: Ev) => boolean) => {
    for (let i = 0; i < 100; i++) {
      if ((await events()).some(hit)) return;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error("没等到");
  };
  // 「perm」那场戏一直等主人点头：这一轮一直在跑
  await api("sessionsSendPrompt", { json: { id, text: "perm" } });
  await seen((e) => e.type === "ask");
  const steered = await api("sessionsSteerTurn", {
    json: { id, text: "also this", files: [img.data] },
  });
  assert.equal(steered.code, 0);
  // 假 agent 把收到的内容块原样说回来：话在前，图片跟在后面
  await seen(
    (e) =>
      e.type === "text" &&
      /Steered — now also: also this\[image\]/.test(e.text ?? ""),
  );
  const got = await events();
  const said = got.filter((e) => e.type === "user");
  assert.deepEqual(
    said.map((e) => [e.text, e.steer, e.files?.length]),
    [
      ["perm", undefined, undefined],
      ["also this", true, 1],
    ],
  );
  assert.equal(got.filter((e) => e.type === "turnStart").length, 1);
  assert.equal(
    (await api("sessionsSteerTurn", { json: { id, text: " " } })).params?.field,
    "text",
  );
  assert.equal(
    (await api("sessionsSteerTurn", { json: { id: "nope", text: "hi" } })).code,
    40405,
  );
  await api("sessionsCancelTurn", { json: { id } });
});

test("排一句、拿走（带附件）：排着的在元数据里；拿走回那几句；坏的请求照样回错", async () => {
  const id = await newSession();
  const img = await upload(id, "c.png", "image", PNG, "image/png");
  type Meta = { queued?: { id: string; text: string; files?: unknown[] }[] };
  const meta = async () =>
    ((await api("sessionsList")).data as (Meta & { id: string })[]).find(
      (s) => s.id === id,
    );
  // 「perm」那场戏一直等主人点头：这一轮一直在跑，话才排得上
  await api("sessionsSendPrompt", { json: { id, text: "perm" } });
  const first = await api("sessionsQueuePrompt", {
    json: { id, text: "later", files: [img.data] },
  });
  assert.equal(first.code, 0);
  await api("sessionsQueuePrompt", { json: { id, text: "front", at: 0 } });
  const queued = (await meta())?.queued ?? [];
  assert.deepEqual(
    queued.map((q) => [q.text, q.files?.length]),
    [
      ["front", undefined],
      ["later", 1],
    ],
  );
  const one = await api("sessionsTakeQueued", {
    json: { id, item: queued[1]?.id },
  });
  assert.deepEqual(
    (one.data as { taken: { text: string }[] }).taken.map((q) => q.text),
    ["later"],
  );
  const rest = await api("sessionsTakeQueued", { json: { id } });
  assert.equal((rest.data as { taken: unknown[] }).taken.length, 1);
  assert.equal((await meta())?.queued, undefined);
  assert.equal(
    (await api("sessionsQueuePrompt", { json: { id, text: "x", at: -1 } }))
      .params?.field,
    "at",
  );
  assert.equal(
    (await api("sessionsTakeQueued", { json: { id, item: "" } })).params?.field,
    "item",
  );
  assert.equal(
    (await api("sessionsTakeQueued", { json: { id: "nope" } })).code,
    40405,
  );
  await api("sessionsCancelTurn", { json: { id } });
});

test("删对话：附件夹一起删", async () => {
  const id = await newSession();
  await upload(id, "a.png", "image", PNG, "image/png");
  const dir = path.join(home, "home", "data", "attachments", id);
  assert.ok(fs.existsSync(dir), "附件存在数据目录下的 attachments/<对话 id>/");
  await api("sessionsDelete", { json: { id } });
  assert.equal(fs.existsSync(dir), false);
});
