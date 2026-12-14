// 打包签名前计算外壳指纹，判断只替换 Resources/app 能否得到同样的外壳。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const root = process.argv[2];
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

function normalizedPlist(file) {
  const plist = JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", file], { encoding: "utf8" }));
  delete plist.CFBundleShortVersionString;
  delete plist.CFBundleVersion;
  return JSON.stringify(plist, (_, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
  });
}

const entries = new Map();
function walk(dir) {
  for (const name of fs.readdirSync(path.join(root, dir))) {
    const rel = path.join(dir, name);
    const file = path.join(root, rel);
    const stat = fs.lstatSync(file);
    if (stat.isDirectory()) {
      if (rel === "Contents/Resources/app" || name === "_CodeSignature") continue;
      entries.set(rel, "dir\t");
      walk(rel);
    } else if (stat.isSymbolicLink()) {
      entries.set(rel, "link\t" + fs.readlinkSync(file));
    } else if (stat.isFile()) {
      const content = rel === "Contents/Info.plist" ? normalizedPlist(file) : fs.readFileSync(file);
      entries.set(rel, "file\t" + (stat.mode & 0o111 ? "x" : "-") + sha256(content));
    } else {
      throw new Error("不支持的外壳文件类型：" + rel);
    }
  }
}

walk("");
const rows = [...entries.keys()].sort().map((rel) => rel + "\t" + entries.get(rel));
console.log(sha256(rows.join("\n")));
