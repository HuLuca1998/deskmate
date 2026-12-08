import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "Deskmate Selfcheck",
  GIT_AUTHOR_EMAIL: "selfcheck@deskmate.local",
  GIT_COMMITTER_NAME: "Deskmate Selfcheck",
  GIT_COMMITTER_EMAIL: "selfcheck@deskmate.local",
};

function git(dir: string, args: string[]): void {
  execFileSync("git", args, { cwd: dir, env: GIT_ENV, stdio: "ignore" });
}

function gitOutput(dir: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd: dir,
    env: GIT_ENV,
    encoding: "utf8",
  }).trim();
}

/**
 * 宿主按本机路径装插件时会走 git clone（只拿已提交内容）。
 * 若本机插件仓库干净，直接把原路径填进设置安装；若有未提交的本地修改，
 * 在临时目录打一份带当前 dist/ 产物的快照仓库（退出时删除），不碰原插件仓库的 git 状态。
 */
export function preparePluginSource(
  pluginPath: string,
  tmpRoot: string,
): { source: string; snapshotted: boolean } {
  const dirty = gitOutput(pluginPath, ["status", "--porcelain"]).length > 0;
  if (!dirty) return { source: pluginPath, snapshotted: false };

  const snapDir = path.join(tmpRoot, "workspace-plugin-local");
  fs.mkdirSync(snapDir, { recursive: true });
  for (const name of ["deskmate-plugin.json", "setting.json", "dist"]) {
    const src = path.join(pluginPath, name);
    if (fs.existsSync(src)) {
      fs.cpSync(src, path.join(snapDir, name), { recursive: true });
    }
  }
  git(snapDir, ["init", "-b", "main"]);
  git(snapDir, ["add", "-A"]);
  git(snapDir, ["commit", "-m", "selfcheck local build snapshot"]);
  return { source: snapDir, snapshotted: true };
}

export function readPluginMenuTitles(pluginPath: string): {
  files: string;
  git: string;
} {
  const raw = JSON.parse(
    fs.readFileSync(path.join(pluginPath, "deskmate-plugin.json"), "utf8"),
  ) as {
    contributes?: { menu?: Array<{ id?: string; title?: string }> };
  };
  const menu = raw.contributes?.menu ?? [];
  const files = menu.find((m) => m.id === "files")?.title;
  const gitTitle = menu.find((m) => m.id === "git")?.title;
  if (!files || !gitTitle) {
    throw new Error("workspace plugin manifest missing files/git menu titles");
  }
  return { files, git: gitTitle };
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) {
    c ^= byte;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 4, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crcBuf]);
}

/** 构造一张 64×64 真 PNG 位图，零依赖，给图片预览校验 naturalWidth/naturalHeight。 */
function makeSamplePng(width = 64, height = 64): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const p = row + 1 + x * 3;
      raw[p] = (x * 4) & 255;
      raw[p + 1] = (y * 4) & 255;
      raw[p + 2] = 180;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

export function buildAppSource(marker: string): string {
  const lines: string[] = [
    "// Demo workspace application for Deskmate live selfcheck",
    `export const BUILD_MARKER = ${JSON.stringify(marker)};`,
    "",
    "export interface MetricRow {",
    "  id: number;",
    "  label: string;",
    "  latencyMs: number;",
    "}",
    "",
  ];
  for (let i = 1; i <= 110; i++) {
    const tag = i === 28 ? marker : `step-${i}`;
    lines.push(
      `export function computeItem${i}(base: number): MetricRow { return { id: ${i}, label: ${JSON.stringify(tag)}, latencyMs: base + ${i} }; }`,
    );
  }
  return `${lines.join("\n")}\n`;
}

export interface WorkspaceFixture {
  projectDir: string;
  worktreeDir: string;
  commitCount: number;
}

/**
 * 构造临时被测项目仓库：
 * - 34 次提交（覆盖 Git 历史每页 30 条的翻页）
 * - 分支 main + feature/demo、一个链接 worktree、一条 stash
 * - 暂存改动 src/staged.ts、未暂存改动 src/app.ts、未跟踪文件 src/untracked.ts
 * - 文本文件、真 PNG 图片 assets/logo.png、二进制文件 data.bin、超过 2 MiB 读取上限的 big-log.txt
 */
export function createWorkspaceFixture(tmpRoot: string): WorkspaceFixture {
  const projectDir = path.join(tmpRoot, "demo-workspace-repo");
  const worktreeDir = path.join(tmpRoot, "wt-feature");
  fs.mkdirSync(path.join(projectDir, "src"), { recursive: true });
  fs.mkdirSync(path.join(projectDir, "assets"), { recursive: true });

  fs.writeFileSync(
    path.join(projectDir, "README.md"),
    "# Demo Workspace Repo\n\nUsed by Deskmate `--only=workspace-plugin` selfcheck.\n",
  );
  fs.writeFileSync(
    path.join(projectDir, "src/app.ts"),
    buildAppSource("initial-v1"),
  );
  fs.writeFileSync(
    path.join(projectDir, "src/staged.ts"),
    'export const stageVersion = "v1";\nexport const enabled = false;\n',
  );
  fs.writeFileSync(path.join(projectDir, "assets/logo.png"), makeSamplePng());
  const binBuf = Buffer.alloc(256);
  binBuf.write("DMBIN\0\x01\x02\x03\x04", "binary");
  fs.writeFileSync(path.join(projectDir, "data.bin"), binBuf);
  fs.writeFileSync(path.join(projectDir, "CHANGELOG.md"), "# Changelog\n");

  git(projectDir, ["init", "-b", "main"]);
  git(projectDir, ["add", "-A"]);
  git(projectDir, ["commit", "-m", "chore: initial fixture repo"]);

  for (let i = 1; i <= 32; i++) {
    fs.appendFileSync(
      path.join(projectDir, "CHANGELOG.md"),
      `- release note entry #${i}\n`,
    );
    git(projectDir, ["add", "CHANGELOG.md"]);
    git(projectDir, ["commit", "-m", `docs: changelog entry #${i}`]);
  }

  const chunk = `${"2026-12-08T12:00:00Z INFO workspace-selfcheck payload line 0123456789abcdef\n".repeat(128)}`;
  const bigLines: string[] = [];
  let total = 0;
  while (total < 2.15 * 1024 * 1024) {
    bigLines.push(chunk);
    total += chunk.length;
  }
  fs.writeFileSync(path.join(projectDir, "big-log.txt"), bigLines.join(""));
  git(projectDir, ["add", "big-log.txt"]);
  git(projectDir, ["commit", "-m", "test: add oversized log file"]);

  git(projectDir, ["branch", "feature/demo"]);
  git(projectDir, ["worktree", "add", worktreeDir, "feature/demo"]);

  fs.appendFileSync(
    path.join(projectDir, "README.md"),
    "\nTemporary stashed note.\n",
  );
  git(projectDir, ["stash", "push", "-m", "wip: demo stash"]);

  fs.writeFileSync(
    path.join(projectDir, "src/staged.ts"),
    'export const stageVersion = "v2-staged";\nexport const enabled = true;\nexport const stagedAt = 2026;\n',
  );
  git(projectDir, ["add", "src/staged.ts"]);

  fs.writeFileSync(
    path.join(projectDir, "src/app.ts"),
    buildAppSource("unstaged-v2"),
  );
  fs.writeFileSync(
    path.join(projectDir, "src/untracked.ts"),
    'export const untrackedNote = "hello from untracked file";\n',
  );

  return { projectDir, worktreeDir, commitCount: 34 };
}
