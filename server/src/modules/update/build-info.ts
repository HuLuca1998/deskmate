import fs from "node:fs";
import path from "node:path";
import { isRepo, readSha256 } from "./releases.ts";

/**
 * 构建时定下的发布信息（docs/adr-006-版本与更新.md §3）：scripts/build-macos-app.sh 写进
 * .app 里的 build-info.json。没有这份文件、或没写发布仓库，就是「未配置发布地址」。
 * 调试时可以用环境变量 DESKMATE_RELEASE_REPO 临时指一个仓库，DESKMATE_UPDATE_API 换掉 GitHub 的 API 地址。
 */
export interface BuildInfo {
  repo: string | null;
  apiBase: string;
  shell: string | null;
  /**
   * 是不是 build-macos-app.sh 打出来的包（有 build-info.json）。不用 app.isPackaged：
   * 它只看可执行文件是不是叫 Electron，而打包脚本为了不改名一串 Helper 保留了这个名字。
   */
  packaged: boolean;
}

const GITHUB_API = "https://api.github.com";

export function readBuildInfo(
  appRoot: string,
  env: NodeJS.ProcessEnv,
): BuildInfo {
  let raw: unknown = null;
  let packaged = false;
  try {
    raw = JSON.parse(
      fs.readFileSync(path.join(appRoot, "build-info.json"), "utf8"),
    );
    packaged = true;
  } catch {
    // 没有这份文件（开发态）：未配置
  }
  const file =
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>)
      : undefined;
  const fromFile = file?.repo;
  const repo = isRepo(env.DESKMATE_RELEASE_REPO)
    ? env.DESKMATE_RELEASE_REPO
    : isRepo(fromFile)
      ? fromFile
      : null;
  const api = env.DESKMATE_UPDATE_API;
  const apiBase =
    api && /^(https:\/\/|http:\/\/127\.0\.0\.1:\d+)/.test(api)
      ? api.replace(/\/$/, "")
      : GITHUB_API;
  return { repo, apiBase, packaged, shell: readSha256(file?.shell) ?? null };
}
