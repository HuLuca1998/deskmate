import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COMPLEX,
  ComplexValueError,
  childTables,
  getValue,
  hasTable,
  parseDoc,
  removeTables,
  renderDoc,
  setValue,
} from "./toml-lines.ts";

const SAMPLE = `# 顶上的注释
model = "gpt-a" # 平时用的
model_provider = 'proxy'
notify = [
  "/bin/x",
  "[not.a.header]",
]
model_reasoning_effort = "low"

[model_providers.proxy]
name = "proxy"
base_url = "https://example.invalid/v1"
wire_api = "responses"
supports_websockets = false

[model_providers.proxy.auth]
command = "/usr/bin/plutil"

[projects."/Users/a/b"]
trust_level = "trusted"
`;

test("读值：单行字符串（转义、单引号）、布尔、数字；数组、多行字符串认作 COMPLEX；跨行的数组里像表头的行不当表头", () => {
  const doc = parseDoc(
    `${SAMPLE}esc = "a\\"b\\u00e9"\nn = 1_000\nmulti = """\n[fake]\n"""\n`,
  );
  assert.equal(getValue(doc, [], "model"), "gpt-a");
  assert.equal(getValue(doc, [], "model_provider"), "proxy");
  assert.equal(getValue(doc, [], "notify"), COMPLEX);
  assert.equal(getValue(doc, [], "model_reasoning_effort"), "low");
  assert.equal(
    getValue(doc, ["model_providers", "proxy"], "supports_websockets"),
    false,
  );
  assert.equal(
    getValue(doc, ["model_providers", "proxy"], "base_url"),
    "https://example.invalid/v1",
  );
  assert.equal(
    getValue(doc, ["projects", "/Users/a/b"], "trust_level"),
    "trusted",
  );
  assert.equal(getValue(doc, ["projects", "/Users/a/b"], "esc"), 'a"bé');
  assert.equal(getValue(doc, ["projects", "/Users/a/b"], "n"), 1000);
  assert.equal(getValue(doc, ["projects", "/Users/a/b"], "multi"), COMPLEX);
  assert.equal(hasTable(doc, ["not", "a", "header"]), false);
  assert.equal(hasTable(doc, ["fake"]), false);
  assert.deepEqual(childTables(doc, ["model_providers"]), ["proxy"]);
});

test("改值：只动那一行，键的写法和行尾注释留着，别的一字不差；值没变不算改", () => {
  const doc = parseDoc(SAMPLE);
  assert.equal(setValue(doc, [], "model", "gpt-b"), true);
  assert.equal(
    renderDoc(doc),
    SAMPLE.replace('model = "gpt-a" # 平时用的', 'model = "gpt-b" # 平时用的'),
  );
  assert.equal(setValue(doc, [], "model", "gpt-b"), false);
  assert.equal(
    setValue(doc, ["model_providers", "proxy"], "supports_websockets", true),
    true,
  );
  assert.equal(renderDoc(doc).includes("supports_websockets = true\n"), true);
});

test("加键：顶层加在最后一个顶层键后面（多行数组之后），表里加在这张表最后，子表不算", () => {
  const doc = parseDoc(SAMPLE);
  setValue(doc, [], "model_catalog_json", "/x/catalog.json");
  setValue(doc, ["model_providers", "proxy"], "http_headers_note", "a");
  const out = renderDoc(doc);
  assert.match(
    out,
    /model_reasoning_effort = "low"\nmodel_catalog_json = "\/x\/catalog.json"\n\n\[model_providers.proxy\]/,
  );
  assert.match(
    out,
    /supports_websockets = false\nhttp_headers_note = "a"\n\n\[model_providers.proxy.auth\]/,
  );
});

test("最后一个键的值跨了多行（数组）：新键加在数组收口之后，不插进数组里", () => {
  const doc = parseDoc('[t]\nargs = [\n  "a",\n]\n');
  setValue(doc, ["t"], "k", "v");
  assert.equal(renderDoc(doc), '[t]\nargs = [\n  "a",\n]\nk = "v"\n');
});

test("没有顶层键时加在第一张表之前；表不存在就在末尾新开一张，隔一个空行", () => {
  const doc = parseDoc("[a]\nx = 1\n");
  setValue(doc, [], "model", "m");
  setValue(doc, ["model_providers", "new one"], "name", "N");
  assert.equal(
    renderDoc(doc),
    'model = "m"\n[a]\nx = 1\n\n[model_providers."new one"]\nname = "N"\n',
  );
  const empty = parseDoc("");
  setValue(empty, ["t"], "k", "v");
  assert.equal(renderDoc(empty), '[t]\nk = "v"\n');
});

test("删键、删整组表（连子表），别的表留着", () => {
  const doc = parseDoc(SAMPLE);
  assert.equal(setValue(doc, [], "model_provider", null), true);
  assert.equal(setValue(doc, [], "nope", null), false);
  assert.equal(removeTables(doc, ["model_providers", "proxy"]), true);
  const out = renderDoc(doc);
  assert.equal(out.includes("model_provider ="), false);
  assert.equal(out.includes("model_providers"), false);
  assert.equal(out.includes("plutil"), false);
  assert.match(out, /\[projects."\/Users\/a\/b"\]\ntrust_level = "trusted"\n$/);
  assert.equal(removeTables(doc, ["model_providers", "proxy"]), false);
});

test("CRLF 的文件：新加和改过的行也带 \\r，没动的行一字不差", () => {
  const src = 'a = "1"\r\n# c\r\n[t]\r\nb = true\r\n';
  const doc = parseDoc(src);
  setValue(doc, [], "a", "2");
  setValue(doc, ["t"], "c", 3);
  setValue(doc, ["u"], "d", "x");
  assert.equal(
    renderDoc(doc),
    'a = "2"\r\n# c\r\n[t]\r\nb = true\r\nc = 3\r\n\r\n[u]\r\nd = "x"\r\n',
  );
});

test("改不了的写法（数组）抛 ComplexValueError，不去动它；写出去的字符串转义引号、反斜杠、换行", () => {
  const doc = parseDoc(SAMPLE);
  assert.throws(() => setValue(doc, [], "notify", "x"), ComplexValueError);
  setValue(doc, [], "model", 'a"b\\c\nd');
  assert.match(
    renderDoc(doc),
    /^# 顶上的注释\nmodel = "a\\"b\\\\c\\nd" # 平时用的\n/,
  );
  assert.equal(getValue(doc, [], "model"), 'a"b\\c\nd');
});

test("表已经用别的写法定义过（点分键、内联表、数组表）：改不了就抛，不在末尾再开一张同名表把配置写成非法的", () => {
  for (const text of [
    'model_providers.x.name = "X"\n',
    '[model_providers]\nx.name = "X"\n',
    '[model_providers]\nx = { name = "X", base_url = "http://a" }\n',
    '[[model_providers.x]]\nname = "X"\n',
  ]) {
    const doc = parseDoc(text);
    assert.throws(
      () => setValue(doc, ["model_providers", "x"], "name", "Y"),
      ComplexValueError,
      text,
    );
    assert.equal(renderDoc(doc), text, "抛了就一个字节都没动");
  }
  // 真的还没有这张表、别的 provider 用什么写法都不相干：照常在末尾新开
  const doc = parseDoc('[model_providers]\ny.name = "Y"\n');
  assert.equal(setValue(doc, ["model_providers", "x"], "name", "X"), true);
  assert.match(renderDoc(doc), /\[model_providers\.x\]\nname = "X"/);
  // 用 [表头] 写的照常改
  const plain = parseDoc('[model_providers.x]\nname = "X"\n');
  assert.equal(setValue(plain, ["model_providers", "x"], "name", "Z"), true);
  assert.equal(renderDoc(plain), '[model_providers.x]\nname = "Z"\n');
});

test("数组里有多行字符串：字符串里像「键 = 值」的行不当成设置，改的是真的那一行", () => {
  const src =
    'notify = ["""\nmodel = "inside"\n[not.a.table]\n"""]\nmodel = "real"\n';
  const doc = parseDoc(src);
  assert.equal(getValue(doc, [], "model"), "real");
  assert.equal(setValue(doc, [], "model", "new"), true);
  assert.equal(
    renderDoc(doc),
    'notify = ["""\nmodel = "inside"\n[not.a.table]\n"""]\nmodel = "new"\n',
  );
  // 字符串没收口（数不清）：后面的行都不碰
  const broken = parseDoc('notify = ["""\nmodel = "inside"\n');
  assert.equal(getValue(broken, [], "model"), undefined);
});

test("删一组表：下一张表头上方紧贴着的注释归下一张表，不跟着删", () => {
  const src = [
    "[model_providers.a]",
    'name = "a"',
    "",
    "# main provider, do not touch",
    "# second line of the note",
    "[model_providers.b]",
    'name = "b"',
    "",
  ].join("\n");
  const doc = parseDoc(src);
  assert.equal(removeTables(doc, ["model_providers", "a"]), true);
  assert.equal(
    renderDoc(doc),
    [
      "# main provider, do not touch",
      "# second line of the note",
      "[model_providers.b]",
      'name = "b"',
      "",
    ].join("\n"),
  );
});

test("连着的两张表都删：夹在中间、写在第二张表头上方的注释跟着删，不挂到后面不相干的表头上", () => {
  const doc = parseDoc(
    [
      "[model_providers.x]",
      'name = "x"',
      "# auth for x",
      "[model_providers.x.auth]",
      'token = "t"',
      "# keep me",
      "[other]",
      "k = 1",
      "",
    ].join("\n"),
  );
  assert.equal(removeTables(doc, ["model_providers", "x"]), true);
  assert.equal(
    renderDoc(doc),
    ["# keep me", "[other]", "k = 1", ""].join("\n"),
  );
});
