import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fileTarget,
  pickOpener,
  projectPath,
  readOpenRequest,
  readOpenTarget,
  splitLine,
} from "./open.ts";

const ROOT = "/Users/me/app";

test("项目内路径：相对的原样收，根里面的绝对路径和 file:// 转成相对的", () => {
  assert.equal(projectPath("src/a.ts"), "src/a.ts");
  assert.equal(projectPath("./src//a.ts"), "src/a.ts");
  assert.equal(projectPath(`${ROOT}/src/a.ts`, ROOT), "src/a.ts");
  assert.equal(
    projectPath(`file://${ROOT}/docs/%E6%96%87.md`, ROOT),
    "docs/文.md",
  );
});

test("项目内路径：越出项目的、根本身、别的协议、反斜杠一律不收", () => {
  assert.equal(projectPath("../secret"), undefined);
  assert.equal(projectPath("src/../../secret"), undefined);
  assert.equal(projectPath("/etc/passwd", ROOT), undefined);
  assert.equal(projectPath("/Users/me/app-other/a.ts", ROOT), undefined);
  assert.equal(projectPath(ROOT, ROOT), undefined);
  assert.equal(projectPath("https://example.com/a.ts"), undefined);
  assert.equal(projectPath("src\\a.ts"), undefined);
  assert.equal(projectPath("."), undefined);
  assert.equal(projectPath("file://%E0%A4%A"), undefined);
});

test("行号的几种写法", () => {
  assert.deepEqual(splitLine("a.ts:12"), { path: "a.ts", line: 12 });
  assert.deepEqual(splitLine("a.ts:12:3"), { path: "a.ts", line: 12 });
  assert.deepEqual(splitLine("a.ts#L12"), { path: "a.ts", line: 12 });
  assert.deepEqual(splitLine("a.ts#L12-L20"), { path: "a.ts", line: 12 });
  assert.deepEqual(splitLine("a.ts(12)"), { path: "a.ts", line: 12 });
  assert.deepEqual(splitLine("a.ts(12,3)"), { path: "a.ts", line: 12 });
  assert.deepEqual(splitLine("a.ts(12, 3)"), { path: "a.ts", line: 12 });
  assert.deepEqual(splitLine("a.ts"), { path: "a.ts" });
  assert.deepEqual(splitLine("a.ts:0"), { path: "a.ts" });
  assert.deepEqual(splitLine(":12"), { path: ":12" });
});

test("对话里的一段文字变成打开目标：带行号、绝对路径都认，项目外的不给", () => {
  assert.deepEqual(fileTarget(`${ROOT}/src/a.ts:228`, "p1", ROOT), {
    kind: "file",
    project: "p1",
    path: "src/a.ts",
    line: 228,
  });
  assert.deepEqual(fileTarget("README.md", "p1", ROOT), {
    kind: "file",
    project: "p1",
    path: "README.md",
  });
  assert.equal(fileTarget("/etc/hosts:3", "p1", ROOT), undefined);
  assert.equal(fileTarget("https://a.com/x", "p1", ROOT), undefined);
  // 链接里百分号编码的路径解开再认
  assert.deepEqual(fileTarget("docs/my%20file.ts:4", "p1", ROOT), {
    kind: "file",
    project: "p1",
    path: "docs/my file.ts",
    line: 4,
  });
  assert.deepEqual(fileTarget("%E8%AE%B0%E5%BD%95.md", "p1", ROOT), {
    kind: "file",
    project: "p1",
    path: "记录.md",
  });
  assert.deepEqual(fileTarget("bad%E8.md", "p1", ROOT), {
    kind: "file",
    project: "p1",
    path: "bad%E8.md",
  });
});

test("收打开目标：逐项检查，多出来的字段丢掉", () => {
  assert.deepEqual(
    readOpenTarget({
      kind: "file",
      project: "p",
      path: "a/b.md",
      line: 3,
      x: 1,
    }),
    { kind: "file", project: "p", path: "a/b.md", line: 3 },
  );
  assert.equal(
    readOpenTarget({ kind: "file", project: "p", path: "/abs" }),
    undefined,
  );
  assert.equal(
    readOpenTarget({ kind: "file", project: "p", path: "a", line: 0 }),
    undefined,
  );
  assert.equal(
    readOpenTarget({ kind: "file", project: "", path: "a" }),
    undefined,
  );
  assert.equal(
    readOpenTarget({ kind: "diff", project: "p", path: "a" }),
    undefined,
  );
  assert.deepEqual(
    readOpenTarget({ kind: "commit", project: "p", oid: "a8f2c1d" }),
    {
      kind: "commit",
      project: "p",
      oid: "a8f2c1d",
    },
  );
  assert.equal(
    readOpenTarget({ kind: "commit", project: "p", oid: "--help" }),
    undefined,
  );
  assert.equal(
    readOpenTarget({ kind: "branch", project: "p", name: "-D" }),
    undefined,
  );
  assert.deepEqual(
    readOpenTarget({ kind: "branch", project: "p", name: "feat/x" }),
    {
      kind: "branch",
      project: "p",
      name: "feat/x",
    },
  );
});

test("收打开请求：来源只认三种", () => {
  const target = { kind: "file", project: "p", path: "a.md" };
  assert.deepEqual(
    readOpenRequest({ target, source: "agent", session: "s1" }),
    {
      target,
      source: "agent",
      session: "s1",
    },
  );
  assert.equal(readOpenRequest({ target, source: "robot" }), undefined);
  assert.equal(readOpenRequest({ target: null, source: "user" }), undefined);
});

test("挑处理者：按声明的种类和扩展名，菜单页用声明的、没写用第一个", () => {
  const plugins = [
    {
      id: "md",
      menu: [{ id: "view" }],
      opens: [{ kind: "file", exts: [".md"] }],
    },
    {
      id: "ws",
      menu: [{ id: "files" }, { id: "git" }],
      opens: [
        { kind: "file" },
        { kind: "gitDiff", menu: "git" },
        { kind: "commit", menu: "nope" },
      ],
    },
    { id: "nomenu", menu: [], opens: [{ kind: "branch" }] },
  ];
  assert.deepEqual(
    pickOpener(plugins, { kind: "file", project: "p", path: "A.MD" }),
    {
      plugin: "md",
      menu: "view",
    },
  );
  assert.deepEqual(
    pickOpener(plugins, { kind: "file", project: "p", path: "a.ts" }),
    {
      plugin: "ws",
      menu: "files",
    },
  );
  assert.deepEqual(
    pickOpener(plugins, { kind: "gitDiff", project: "p", path: "a.ts" }),
    {
      plugin: "ws",
      menu: "git",
    },
  );
  assert.deepEqual(
    pickOpener(plugins, { kind: "commit", project: "p", oid: "abcdef1" }),
    {
      plugin: "ws",
      menu: "files",
    },
  );
  assert.equal(
    pickOpener(plugins, { kind: "branch", project: "p", name: "main" }),
    undefined,
  );
});

test("看改动的目标可以带提交号：只收十六进制，别的写法整条不收", () => {
  const base = { kind: "gitDiff", project: "p", path: "a.ts" };
  assert.deepEqual(readOpenTarget(base), base);
  assert.deepEqual(readOpenTarget({ ...base, commit: "abc1234" }), {
    ...base,
    commit: "abc1234",
  });
  for (const commit of ["HEAD", "main", "--all", "abc", "ABC1234", 7])
    assert.equal(
      readOpenTarget({ ...base, commit }),
      undefined,
      String(commit),
    );
});

test("收文件夹目标：项目内相对路径才收，不带行号", () => {
  assert.deepEqual(
    readOpenTarget({ kind: "folder", project: "p", path: "a/b", line: 3 }),
    { kind: "folder", project: "p", path: "a/b" },
  );
  assert.equal(
    readOpenTarget({ kind: "folder", project: "p", path: "/abs" }),
    undefined,
  );
  assert.equal(
    readOpenTarget({ kind: "folder", project: "p", path: "../x" }),
    undefined,
  );
});
