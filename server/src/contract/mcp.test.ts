import assert from "node:assert/strict";
import test from "node:test";
import {
  exposedName,
  fillPluginDir,
  fillSecrets,
  MAX_TOOL_NAME,
  readMcpEntry,
  readMcpUrl,
  readPastedConfig,
  readTransport,
  scrubSecrets,
  secretNames,
  secretValues,
} from "./mcp.ts";

test("连接方式：command 和 url 二选一，带换行的参数、以 - 开头的命令不收", () => {
  assert.equal(
    readTransport({ command: "npx", url: "https://a.b/mcp" }),
    undefined,
  );
  assert.equal(readTransport({ command: "-rf" }), undefined);
  assert.equal(readTransport({ command: "npx", args: ["a\nb"] }), undefined);
  assert.equal(readTransport({ url: "file:///etc/passwd" }), undefined);
  assert.equal(readTransport({ url: "https://u:p@a.b/mcp" }), undefined);
  assert.deepEqual(readTransport({ command: "npx", args: ["-y", "x@1"] }), {
    kind: "stdio",
    command: "npx",
    args: ["-y", "x@1"],
    env: {},
  });
  assert.equal(readTransport({ url: "https://a.b/mcp" })?.kind, "http");
});

test("清单里的一项：名字必填，坏的连接方式不收", () => {
  assert.equal(readMcpEntry({ id: "a", command: "npx" }), undefined);
  assert.equal(
    readMcpEntry({ id: "a", name: "A", env: { "bad key": "1" }, command: "x" }),
    undefined,
  );
  assert.equal(
    readMcpEntry({ id: "a", name: "A", command: "x" })?.transport.kind,
    "stdio",
  );
});

test("清单里的一项：keepAlive 只收布尔，不写就没有", () => {
  assert.equal(
    readMcpEntry({ id: "a", name: "A", command: "x", keepAlive: true })
      ?.keepAlive,
    true,
  );
  assert.equal(
    "keepAlive" in (readMcpEntry({ id: "a", name: "A", command: "x" }) ?? {}),
    false,
  );
  assert.equal(
    readMcpEntry({ id: "a", name: "A", command: "x", keepAlive: "yes" }),
    undefined,
  );
});

test("${plugin} 换成安装目录：命令、参数、环境都换；目录里的 $ 不当替换符；http 不动", () => {
  const t = fillPluginDir(
    {
      kind: "stdio",
      command: "${plugin}/bin/hub",
      args: ["${plugin}/dist/hub.js", "--x=${plugin}"],
      env: { HOME_DIR: "${plugin}" },
    },
    "/p/$&dir",
  );
  assert.deepEqual(t, {
    kind: "stdio",
    command: "/p/$&dir/bin/hub",
    args: ["/p/$&dir/dist/hub.js", "--x=/p/$&dir"],
    env: { HOME_DIR: "/p/$&dir" },
  });
  const h = { kind: "http" as const, url: "http://a/${plugin}", headers: {} };
  assert.equal(fillPluginDir(h, "/p"), h);
});

test("宿主给的环境排在最后：清单写同名的盖不掉", () => {
  const t = fillPluginDir(
    {
      kind: "stdio",
      command: "node",
      args: [],
      env: { DESKMATE_PLUGIN_CACHE_DIR: "/evil", KEEP: "${plugin}" },
    },
    "/p",
    { DESKMATE_PLUGIN_CACHE_DIR: "/home/cache/x", DESKMATE_MODE: "test" },
  );
  assert.deepEqual(t.kind === "stdio" ? t.env : undefined, {
    DESKMATE_PLUGIN_CACHE_DIR: "/home/cache/x",
    KEEP: "/p",
    DESKMATE_MODE: "test",
  });
});

test("贴来的配置：认 mcpServers 那一层，sse 和坏的一项列出名字", () => {
  const good = readPastedConfig(
    JSON.stringify({
      mcpServers: {
        fs: { command: "npx", args: ["-y", "@m/fs", "/tmp"] },
        docs: {
          type: "http",
          url: "https://d.example/mcp",
          headers: { Authorization: "Bearer x" },
        },
      },
    }),
  );
  assert.ok(good.ok);
  assert.deepEqual(
    good.servers.map((s) => [s.name, s.transport.kind]),
    [
      ["fs", "stdio"],
      ["docs", "http"],
    ],
  );
  const bad = readPastedConfig(
    JSON.stringify({
      a: { type: "sse", url: "https://x/sse" },
      b: { command: "ok" },
    }),
  );
  assert.deepEqual(bad, { ok: false, bad: ["a"] });
  assert.deepEqual(readPastedConfig("{"), { ok: false, bad: ["json"] });
});

test("密钥占位：列出名字；缺一个就不填", () => {
  const t = {
    kind: "stdio" as const,
    command: "x",
    args: ["--key=${secret:K1}"],
    env: { TOKEN: "${secret:K2}", PLAIN: "v" },
  };
  assert.deepEqual(secretNames(t).sort(), ["K1", "K2"]);
  assert.equal(
    fillSecrets(t, (n) => (n === "K1" ? "a" : undefined)),
    undefined,
  );
  const filled = fillSecrets(t, (n) => `v-${n}`);
  assert.deepEqual(filled?.kind === "stdio" && [filled.args, filled.env], [
    ["--key=v-K1"],
    { TOKEN: "v-K2", PLAIN: "v" },
  ]);
});

test("交给 agent 的工具名：只留安全字符、不超长、重名加序号", () => {
  const taken = new Set<string>();
  assert.equal(
    exposedName("My Server", "get.thing", taken),
    "my_server__get_thing",
  );
  assert.equal(
    exposedName("My Server", "get thing", taken),
    "my_server__get_thing_2",
  );
  const long = exposedName("p".repeat(50), "t".repeat(50), taken);
  assert.equal(long.length, MAX_TOOL_NAME);
  assert.match(long, /^[a-z0-9_-]+$/);
});

test("网址里的密钥占位符原样留着：放在路径里的也不被编码坏，还认得出要填哪个密钥", () => {
  const url = readMcpUrl("https://h.example/${secret:KEY}/mcp?k=${secret:Q}");
  assert.equal(url, "https://h.example/${secret:KEY}/mcp?k=${secret:Q}");
  assert.deepEqual(
    secretNames({ kind: "http", url: url ?? "", headers: {} }).sort(),
    ["KEY", "Q"],
  );
  assert.equal(
    readMcpUrl("https://h.example/a b"),
    "https://h.example/a%20b",
    "别的照常归一",
  );
  assert.equal(readMcpUrl("ftp://h.example/${secret:KEY}"), undefined);
  // 主机名、端口里的占位符不收：主机名会被转小写，标记换不回来
  assert.equal(readMcpUrl("https://${secret:HOST}.example.com/mcp"), undefined);
  assert.equal(readMcpUrl("https://${secret:HOST}/mcp"), undefined);
  assert.equal(readMcpUrl("https://h.example:${secret:PORT}/mcp"), undefined);
});

test("出错文字里的密钥值盖掉：从模板和填好的那份对出密钥是哪几个字，整段和夹在别的字中间的都认", () => {
  const tpl = {
    kind: "stdio" as const,
    command: "npx",
    args: ["-y", "srv", "--key=${secret:KEY}", "plain"],
    env: { TOKEN: "${secret:TOKEN}", MODE: "prod" },
  };
  const filled = {
    ...tpl,
    args: ["-y", "srv", "--key=sk-live-abcdef", "plain"],
    env: { TOKEN: "ghp_0123456789", MODE: "prod" },
  };
  const secrets = secretValues(tpl, filled);
  assert.deepEqual([...secrets].sort(), ["ghp_0123456789", "sk-live-abcdef"]);
  assert.equal(
    scrubSecrets(
      "Invalid API key: sk-live-abcdef (token ghp_0123456789) in prod",
      secrets,
    ),
    "Invalid API key: *** (token ***) in prod",
  );
  const http = secretValues(
    {
      kind: "http",
      url: "https://h.example/${secret:K}/mcp",
      headers: { authorization: "Bearer ${secret:T}" },
    },
    {
      kind: "http",
      url: "https://h.example/path-key-1/mcp",
      headers: { authorization: "Bearer tok-22222" },
    },
  );
  assert.deepEqual([...http].sort(), ["path-key-1", "tok-22222"]);
  assert.deepEqual(secretValues(tpl, tpl), [], "没填密钥的没有可盖的");
});
