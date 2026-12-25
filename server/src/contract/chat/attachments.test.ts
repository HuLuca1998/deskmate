import assert from "node:assert/strict";
import { test } from "node:test";
import {
  findRefs,
  imageMime,
  isLongPaste,
  isRelPath,
  MAX_ATTACHMENTS,
  rankPaths,
  readAttachment,
  readAttachments,
  refToken,
  withFolders,
} from "./attachments.ts";

const STORED = `${"a".repeat(32)}.png`;

test("附件：传上来的要有 stored，文件夹要有绝对路径，两样不能同时有", () => {
  assert.ok(readAttachment({ kind: "image", name: "a.png", stored: STORED }));
  assert.ok(
    readAttachment({ kind: "folder", name: "src", path: "/Users/me/src" }),
  );
  assert.equal(readAttachment({ kind: "image", name: "a.png" }), undefined);
  assert.equal(
    readAttachment({ kind: "folder", name: "src", stored: STORED }),
    undefined,
  );
  assert.equal(
    readAttachment({ kind: "file", name: "a", stored: STORED, path: "/x" }),
    undefined,
  );
  assert.equal(
    readAttachment({ kind: "folder", name: "src", path: "relative/src" }),
    undefined,
  );
  assert.equal(
    readAttachment({ kind: "file", name: "a", stored: "../../etc/passwd" }),
    undefined,
  );
  assert.equal(
    readAttachment({ kind: "file", name: "  ", stored: STORED }),
    undefined,
  );
  assert.equal(
    readAttachment({ kind: "video", name: "a", stored: STORED }),
    undefined,
  );
  const many = Array.from({ length: MAX_ATTACHMENTS + 1 }, () => ({
    kind: "file",
    name: "a",
    stored: STORED,
  }));
  assert.equal(readAttachments(many), undefined);
});

test("相对路径：不许往上跑、不许绝对路径，文件夹可以以 / 结尾", () => {
  assert.ok(isRelPath("src/a.ts"));
  assert.ok(isRelPath("src/"));
  assert.equal(isRelPath("../a"), false);
  assert.equal(isRelPath("src/../../a"), false);
  assert.equal(isRelPath("/etc/passwd"), false);
  assert.equal(isRelPath("a//b"), false);
  assert.equal(isRelPath(""), false);
});

test("@ 引用：开头或空白后的 @，去掉尾巴上的标点；邮箱、往上跑的不算", () => {
  assert.deepEqual(findRefs("看 @src/a.ts，再看@b @docs/ 和 x@y.com @../up"), [
    { at: 2, path: "src/a.ts", end: 11 },
    { at: 17, path: "docs/", end: 23 },
  ]);
  assert.deepEqual(findRefs("@README.md"), [
    { at: 0, path: "README.md", end: 10 },
  ]);
  // 英文句末的标点不算路径
  assert.deepEqual(findRefs("see @docs/a.md."), [
    { at: 4, path: "docs/a.md", end: 14 },
  ]);
});

test("带空格、@、中文标点的路径：写成带引号的引用，写进去再认回来是同一个路径", () => {
  for (const path of [
    "docs/My Notes.md",
    "packages/@scope/x.ts",
    "\u8bbe\u8ba1\uff08\u7ec8\u7a3f\uff09.md",
  ]) {
    const token = refToken(path);
    assert.equal(token, `@"${path}"`);
    const text = `look at ${token} please`;
    const [ref] = findRefs(text);
    assert.equal(ref?.path, path);
    assert.equal(
      text.slice(ref?.at, ref?.end),
      token,
      "at、end 正好框住整个引用",
    );
  }
  // 普通路径不加引号；往上跑的带引号也不认
  assert.equal(refToken("src/a.ts"), "@src/a.ts");
  assert.deepEqual(findRefs('see @"../secret file"'), []);
});

test("长文字：超过 20 行或 2000 字才折", () => {
  assert.equal(isLongPaste("a\n".repeat(19)), false);
  assert.equal(isLongPaste("a\n".repeat(20)), true);
  assert.equal(isLongPaste("x".repeat(2000)), false);
  assert.equal(isLongPaste("x".repeat(2001)), true);
});

test("按文件头认图片：png、jpeg、gif、webp，别的不认", () => {
  const b = (...xs: number[]) => new Uint8Array(xs);
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
  assert.equal(imageMime(b(0x89, 0x50, 0x4e, 0x47)), "image/png");
  assert.equal(imageMime(b(0xff, 0xd8, 0xff, 0xe0)), "image/jpeg");
  assert.equal(imageMime(b(...ascii("GIF89a"))), "image/gif");
  assert.equal(
    imageMime(b(...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP"))),
    "image/webp",
  );
  assert.equal(imageMime(b(...ascii("<svg"))), undefined);
  assert.equal(imageMime(b()), undefined);
});

test("@ 列表排序：路径前缀 > 名字开头 > 名字包含 > 路径包含 > 按顺序出现；以 / 结尾只列下一层", () => {
  const all = withFolders([
    "client/src/composer.tsx",
    "docs/composer-notes.md",
    "server/src/compose.ts",
    "server/src/chat/live.ts",
    "README.md",
  ]);
  assert.ok(all.length > 5, "推出了文件夹");
  assert.deepEqual(
    rankPaths("compo", all).map((h) => h.path),
    // 都是名字开头：浅的在前，同样深按路径
    [
      "docs/composer-notes.md",
      "client/src/composer.tsx",
      "server/src/compose.ts",
    ],
  );
  assert.deepEqual(rankPaths("server/", all), [
    { path: "server/src/", dir: true },
  ]);
  assert.deepEqual(
    rankPaths("server/src/", all).map((h) => h.path),
    ["server/src/chat/", "server/src/compose.ts"],
  );
  assert.deepEqual(
    rankPaths("ssl", all).map((h) => h.path),
    ["server/src/chat/live.ts"],
  );
  assert.deepEqual(rankPaths("zzz", all), []);
});
