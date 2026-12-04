import fs from "node:fs";
import path from "node:path";
import { ApiError, ERRORS, type ErrorDef } from "../../contract/api/errors.ts";
import {
  IDLE_PROGRESS,
  type Msg,
  msg,
  type UpdateInfo,
  type UpdateProgress,
  type UpdateState,
} from "../../contract/update-state.ts";
import { logPath } from "../../store/log-file.ts";
import type { BuildInfo } from "./build-info.ts";
import { download } from "./download.ts";
import { relaunchAfterExit, replace, unpack } from "./install.ts";
import {
  pendingNotes,
  pickAsset,
  type Release,
  readReleases,
} from "./releases.ts";

/**
 * 版本检查与一键更新的状态机（docs/adr-006-版本与更新.md）。照 acpp：每天查一次 Releases，
 * 下载在后台跑、可暂停续传、按停滞判失败；装好之后正常退出，由一个脱离出去的 sh 拉起新版。
 */

export interface UpdaterDeps {
  currentVersion: string;
  build: BuildInfo;
  /** 放半成品的目录；undefined 时不下载（自查） */
  cacheDir: string | undefined;
  /** 当前的 .app；null 是开发态，只提示不安装 */
  bundle: string | null;
  arch: string;
  onChange(state: UpdateState): void;
  /** 装好了：正常退出 */
  quit(): void;
  /** 退出后拉起新版；不给就用 relaunchAfterExit（测试里换掉，免得真去打开一个假的 .app） */
  relaunch?(bundle: string): void;
}

const DAY = 24 * 60 * 60 * 1000;
const STALL_MS = 90_000;
const PAUSE = new Error("update paused");
const DISCARD = new Error("update discarded");

/** 出错 → 给人看的一句：ApiError 带着码和参数；别的异常归到 fallback，原文只当参数（进日志） */
function toMsg(err: unknown, fallback: ErrorDef): Msg {
  if (err instanceof ApiError) return msg(err.def.key, err.params);
  return msg(fallback.key, {
    detail: err instanceof Error ? err.message : String(err),
  });
}

export class Updater {
  private readonly deps: UpdaterDeps;
  private info: UpdateInfo;
  private progress: UpdateProgress = IDLE_PROGRESS;
  private releases: Release[] = [];
  private job: AbortController | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private lastEmit = 0;
  private inflight: Promise<UpdateState> | undefined;
  private samples: Array<[time: number, bytes: number]> = [];

  constructor(deps: UpdaterDeps) {
    this.deps = deps;
    this.info = {
      currentVersion: deps.currentVersion,
      repo: deps.build.repo,
      latestVersion: null,
      hasUpdate: false,
      pending: [],
      pendingMore: 0,
      checkedAt: null,
      checkError: null,
      canApply: deps.bundle !== null,
      checking: false,
    };
  }

  state(): UpdateState {
    return { info: this.info, progress: this.progress };
  }

  /** 打开后先查一次，之后每天一次 */
  startDaily(): void {
    if (!this.info.repo) return;
    void this.check();
    this.timer = setInterval(() => void this.check(), DAY);
  }

  stop(): void {
    clearInterval(this.timer);
    this.job?.abort(PAUSE);
  }

  /** 查一次。正在查时不另开一次，等的是同一次的结果 */
  check(): Promise<UpdateState> {
    const repo = this.info.repo;
    if (!repo) return Promise.resolve(this.state());
    this.inflight ??= this.fetchReleases(repo).finally(() => {
      this.inflight = undefined;
    });
    return this.inflight;
  }

  private async fetchReleases(repo: string): Promise<UpdateState> {
    this.setInfo({ checking: true });
    try {
      const response = await fetch(
        `${this.deps.build.apiBase}/repos/${repo}/releases?per_page=20`,
        {
          headers: {
            "User-Agent": "deskmate-updater",
            Accept: "application/vnd.github+json",
          },
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (response.status === 404)
        throw new ApiError(ERRORS.updateNoReleases, { repo });
      if (!response.ok)
        throw new ApiError(ERRORS.updateGithub, { status: response.status });
      this.releases = readReleases(await response.json());
      const latest = this.releases[0];
      const { pending, more } = pendingNotes(
        this.releases,
        this.info.currentVersion,
      );
      this.setInfo({
        latestVersion: latest?.version ?? null,
        hasUpdate: pending.length > 0,
        pending,
        pendingMore: more,
        checkError: latest ? null : msg(ERRORS.updateNoReleases.key, { repo }),
      });
      // 上一次更新失败的提示是旧消息了：这次查成功了就收掉，免得设置里一直挂着
      // （实测：发布后一分钟内 GitHub 接口还是旧列表，那时点更新会失败；再查到新版时那句失败还留着）
      if (this.progress.phase === "failed") this.setProgress(IDLE_PROGRESS);
      this.notePausedPart();
    } catch (err) {
      this.setInfo({ checkError: toMsg(err, ERRORS.updateNetwork) });
    } finally {
      this.setInfo({ checking: false, checkedAt: new Date().toISOString() });
    }
    return this.state();
  }

  /** 开始（或续上）一次更新。已经在跑就原样返回，不开第二份 */
  apply(): UpdateState {
    const busy = ["downloading", "unpacking", "installing", "restarting"];
    if (busy.includes(this.progress.phase)) return this.state();
    const target = this.target();
    const bundle = this.deps.bundle;
    if (!bundle) return this.fail(null, msg(ERRORS.updateDevBuild.key));
    if (!target || !this.deps.cacheDir)
      return this.fail(null, msg(ERRORS.updateNoTarget.key));
    const asset = pickAsset(target, this.deps.arch);
    if (!asset)
      return this.fail(
        target.version,
        msg(ERRORS.updateNoAsset.key, {
          version: target.version,
          arch: this.deps.arch,
        }),
      );
    const part = this.partPath(target.version);
    this.cleanOtherParts(part);
    const job = new AbortController();
    this.job = job;
    this.samples = [];
    this.setProgress({
      phase: "downloading",
      version: target.version,
      downloaded: sizeOf(part),
      total: asset.size,
      speed: 0,
      message: msg("update.progress.downloading"),
      error: null,
    });
    void this.run(asset.url, part, bundle, job);
    return this.state();
  }

  pause(): UpdateState {
    if (this.progress.phase === "downloading") this.job?.abort(PAUSE);
    return this.state();
  }

  discard(): UpdateState {
    this.job?.abort(DISCARD);
    if (this.progress.version)
      fs.rmSync(this.partPath(this.progress.version), { force: true });
    this.setProgress(IDLE_PROGRESS);
    return this.state();
  }

  private async run(
    url: string,
    part: string,
    bundle: string,
    job: AbortController,
  ): Promise<void> {
    try {
      await download(url, part, {
        stallMs: STALL_MS,
        maxRetries: 5,
        backoffMs: 3_000,
        signal: job.signal,
        onProgress: (downloaded, total) => this.onBytes(downloaded, total),
        onReconnect: () =>
          this.setProgress({ message: msg("update.progress.reconnecting") }),
      });
      this.setProgress({
        phase: "unpacking",
        message: msg("update.progress.unpacking"),
        speed: 0,
      });
      const fresh = await unpack(part, `${part}.unpacked`);
      this.setProgress({
        phase: "installing",
        message: msg("update.progress.installing"),
      });
      await replace(fresh, bundle);
      fs.rmSync(`${part}.unpacked`, { recursive: true, force: true });
      fs.rmSync(part, { force: true });
      this.setProgress({
        phase: "restarting",
        message: msg("update.progress.restarting"),
      });
      (
        this.deps.relaunch ??
        ((b) =>
          relaunchAfterExit(b, process.pid, { log: logPath("relaunch.log") }))
      )(bundle);
      setTimeout(() => this.deps.quit(), 300);
    } catch (err) {
      if (job.signal.reason === DISCARD) return;
      if (job.signal.reason === PAUSE) {
        this.setProgress({
          phase: "paused",
          message: msg("update.progress.paused"),
          speed: 0,
        });
        return;
      }
      this.fail(this.progress.version, toMsg(err, ERRORS.updateDownload));
    }
  }

  /** 要装的那一版：最新的、比当前新的 */
  private target(): Release | undefined {
    const latest = this.releases[0];
    return latest && this.info.pending[0]?.version === latest.version
      ? latest
      : undefined;
  }

  private partPath(version: string): string {
    return path.join(
      this.deps.cacheDir ?? "",
      `Deskmate-${version}-${this.deps.arch}.zip`,
    );
  }

  /** 上次暂停或重启前没下完的：显示成「已暂停」，带上下到哪了 */
  private notePausedPart(): void {
    const target = this.target();
    if (!target || this.progress.phase !== "idle" || !this.deps.cacheDir)
      return;
    const size = sizeOf(this.partPath(target.version));
    if (size === 0) return;
    const total = pickAsset(target, this.deps.arch)?.size ?? 0;
    this.setProgress({
      phase: "paused",
      version: target.version,
      downloaded: size,
      total,
      message: msg("update.progress.leftover"),
    });
  }

  /** 目标版本换了，别的版本留下的半截再也用不上 */
  private cleanOtherParts(keep: string): void {
    const dir = this.deps.cacheDir;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      if (file !== keep) fs.rmSync(file, { recursive: true, force: true });
    }
  }

  /** 记字节数、算最近 3 秒的平均速度；最多每 250ms 通知一次页面 */
  private onBytes(downloaded: number, total: number): void {
    const now = Date.now();
    this.samples.push([now, downloaded]);
    this.samples = this.samples.filter(([t]) => now - t <= 3_000);
    const [t0, b0] = this.samples[0] ?? [now, downloaded];
    const speed = now > t0 ? ((downloaded - b0) * 1000) / (now - t0) : 0;
    this.progress = {
      ...this.progress,
      downloaded,
      total,
      speed,
      message: msg("update.progress.downloading"),
    };
    if (now - this.lastEmit >= 250 || downloaded === total) this.emit();
  }

  private fail(version: string | null, error: Msg): UpdateState {
    this.setProgress({
      ...IDLE_PROGRESS,
      phase: "failed",
      version,
      error,
      message: null,
    });
    return this.state();
  }

  private setInfo(patch: Partial<UpdateInfo>): void {
    this.info = { ...this.info, ...patch };
    this.emit();
  }

  private setProgress(patch: Partial<UpdateProgress>): void {
    // 换阶段记一行日志（下载中的字节进度不记）：更新出了事能查到走到哪一步
    if (patch.phase && patch.phase !== this.progress.phase)
      console.log(
        `update: ${patch.phase} ${patch.version ?? this.progress.version ?? ""}`,
        patch.error ? JSON.stringify(patch.error) : "",
      );
    this.progress = { ...this.progress, ...patch };
    this.emit();
  }

  private emit(): void {
    this.lastEmit = Date.now();
    this.deps.onChange(this.state());
  }
}

function sizeOf(file: string): number {
  try {
    return fs.statSync(file).size;
  } catch {
    // 没有这个文件
    return 0;
  }
}
