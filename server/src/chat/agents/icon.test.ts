import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readAsarEntry, readIcon } from "./icon.ts";

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("fake-png-body"),
]);

/** 照 asar 的格式拼一个：[4][pickle 长][pickle 内长][json 长] json 补齐 4 字节，后面接文件内容 */
function writeAsar(file: string, files: Record<string, Buffer>): void {
  let offset = 0;
  const tree: Record<
    string,
    { size: number; offset: string } | { files: unknown }
  > = {};
  const bodies: Buffer[] = [];
  for (const [name, data] of Object.entries(files)) {
    const parts = name.split("/");
    let node = tree as Record<string, unknown>;
    for (const dir of parts.slice(0, -1)) {
      if (!node[dir]) node[dir] = { files: {} };
      const next = node[dir] as { files: Record<string, unknown> };
      node = next.files;
    }
    node[parts.at(-1) as string] = {
      size: data.length,
      offset: String(offset),
    };
    offset += data.length;
    bodies.push(data);
  }
  const json = Buffer.from(JSON.stringify({ files: tree }));
  const padded = Buffer.concat([
    json,
    Buffer.alloc((4 - (json.length % 4)) % 4),
  ]);
  const head = Buffer.alloc(16);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(padded.length + 8, 4);
  head.writeUInt32LE(padded.length + 4, 8);
  head.writeUInt32LE(json.length, 12);
  fs.writeFileSync(file, Buffer.concat([head, padded, ...bodies]));
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "icon-"));

test("asar 里按目录表的偏移取出文件，子目录也行；找不到、太大回 undefined", () => {
  const file = path.join(tmp(), "app.asar");
  writeAsar(file, {
    "a.txt": Buffer.from("hello"),
    "img/tray.png": PNG,
    "big.bin": Buffer.alloc(100),
  });
  assert.equal(readAsarEntry(file, "a.txt")?.toString(), "hello");
  assert.deepEqual(readAsarEntry(file, "img/tray.png"), PNG);
  assert.equal(readAsarEntry(file, "img/none.png"), undefined);
  assert.equal(readAsarEntry(file, "big.bin", 50), undefined);
  assert.equal(
    readAsarEntry(path.join(tmp(), "missing.asar"), "a.txt"),
    undefined,
  );
  const cut = path.join(tmp(), "cut.asar");
  fs.writeFileSync(
    cut,
    fs.readFileSync(file).subarray(0, fs.statSync(file).size - 50),
  );
  assert.equal(readAsarEntry(cut, "big.bin"), undefined, "文件被截断，读不满");
  const junk = path.join(tmp(), "junk.asar");
  fs.writeFileSync(junk, "not an asar at all");
  assert.equal(readAsarEntry(junk, "a.txt"), undefined);
});

test("图标：先找第一个根目录，再找第二个；只认 PNG；asar 里的也能读", () => {
  const sys = tmp();
  const user = tmp();
  const res = path.join(user, "Foo.app", "Contents", "Resources");
  fs.mkdirSync(res, { recursive: true });
  fs.writeFileSync(path.join(res, "tray.png"), PNG);
  fs.writeFileSync(path.join(res, "fake.png"), "GIF89a not a png");
  writeAsar(path.join(res, "app.asar"), { "trayTemplate.png": PNG });
  const url = readIcon(
    { app: "Foo.app", file: "Contents/Resources/tray.png" },
    [sys, user],
  );
  assert.equal(url, `data:image/png;base64,${PNG.toString("base64")}`);
  assert.equal(
    readIcon(
      {
        app: "Foo.app",
        file: "Contents/Resources/app.asar",
        asarEntry: "trayTemplate.png",
      },
      [sys, user],
    ),
    url,
  );
  assert.equal(
    readIcon({ app: "Foo.app", file: "Contents/Resources/fake.png" }, [
      sys,
      user,
    ]),
    undefined,
  );
  assert.equal(
    readIcon({ app: "Bar.app", file: "x.png" }, [sys, user]),
    undefined,
    "没装",
  );
});

test("读 asar 时临时关掉 Electron 的 asar 支持，读完（成功、失败都）恢复原值", () => {
  const proc = process as { noAsar?: boolean };
  const before = proc.noAsar;
  const file = path.join(tmp(), "app.asar");
  writeAsar(file, { "a.txt": Buffer.from("hi") });
  try {
    for (const was of [false, undefined]) {
      proc.noAsar = was;
      assert.equal(readAsarEntry(file, "a.txt")?.toString(), "hi");
      assert.equal(proc.noAsar, was);
      assert.equal(
        readAsarEntry(path.join(tmp(), "none.asar"), "a.txt"),
        undefined,
      );
      assert.equal(proc.noAsar, was);
    }
  } finally {
    proc.noAsar = before;
  }
});
