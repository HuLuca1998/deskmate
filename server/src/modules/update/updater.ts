import { createHash } from "node:crypto";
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
import { replaceApp, type SignBundle, unpackApp } from "./patch.ts";
import {
  pendingNotes,
  pickAsset,
  pickManifest,
  pickPatch,
  type Release,
  type ReleaseAsset,
  readManifest,
  readReleases,
  type UpdateManifest,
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
  /** 缺省取当前进程的 Electron 版本；纯 Node 没有这个版本。 */
  electronVersion?: string;
  /** 测试用假的签名函数，避免给临时目录真签名。 */
  signBundle?: SignBundle;
  onChange(state: UpdateState): void;
  /** 装好了：正常退出 */
  quit(): void;
  /** 退出后拉起新版；不给就用 relaunchAfterExit（测试里换掉，免得真去打开一个假的 .app） */
  relaunch?(bundle: string): void;
}

type Plan = NonNullable<UpdateState["plan"]>;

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
  private plan: Plan | null = null;
  private manifest: UpdateManifest | undefined;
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
      next: null,
      canApply: deps.bundle !== null && !!deps.cacheDir,
      checking: false,
    };
  }

  state(): UpdateState {
    return { info: this.info, progress: this.progress, plan: this.plan };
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
      const releases = readReleases(await response.json());
      const latest = releases[0];
      const { pending, more } = pendingNotes(
        releases,
        this.info.currentVersion,
      );
      const target =
        latest && pending.length && this.info.canApply ? latest : undefined;
      const asset = target && pickManifest(target, this.deps.arch);
      // 预告失败不影响查版本。安装时仍须拿到发布声明的清单，不能跳过校验。
      const manifest =
        target && asset
          ? await this.loadManifest(asset, target.version).catch(
              () => undefined,
            )
          : undefined;
      this.releases = releases;
      this.manifest = manifest;
      this.setInfo({
        next: target ? this.preview(target, manifest) : null,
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
    if (this.job || this.progress.phase === "restarting") return this.state();
    const target = this.target();
    const bundle = this.deps.bundle;
    if (!bundle) return this.fail(null, msg(ERRORS.updateDevBuild.key));
    if (!target || !this.deps.cacheDir)
      return this.fail(null, msg(ERRORS.updateNoTarget.key));
    const manifestAsset = pickManifest(target, this.deps.arch);
    const full = pickAsset(target, this.deps.arch);
    if (!manifestAsset && !full)
      return this.fail(target.version, this.noAsset(target.version));

    const resumeFull =
      this.progress.phase === "paused" &&
      this.progress.version === target.version &&
      this.plan === "full";
    const job = new AbortController();
    this.job = job;
    this.plan = null;
    this.setProgress({
      ...IDLE_PROGRESS,
      phase: "downloading",
      version: target.version,
      message: msg("update.progress.downloading"),
    });
    void this.run(target, manifestAsset, full, bundle, job, resumeFull);
    return this.state();
  }

  pause(): UpdateState {
    if (this.progress.phase === "downloading") this.job?.abort(PAUSE);
    return this.state();
  }

  discard(): UpdateState {
    if (["unpacking", "installing", "restarting"].includes(this.progress.phase))
      return this.state();
    this.job?.abort(DISCARD);
    if (this.progress.version) this.discardParts(this.progress.version);
    this.setProgress(IDLE_PROGRESS);
    return this.state();
  }

  private noAsset(version: string): Msg {
    return msg(ERRORS.updateNoAsset.key, { version, arch: this.deps.arch });
  }

  private patch(target: Release, manifest: UpdateManifest | undefined) {
    return pickPatch(target, manifest, {
      electron: this.deps.electronVersion ?? process.versions.electron,
      shell: this.deps.build.shell,
    });
  }

  private preview(
    target: Release,
    manifest: UpdateManifest | undefined,
  ): UpdateInfo["next"] {
    if (manifest && this.patch(target, manifest))
      return { plan: "patch", size: manifest.app.size };
    const size = manifest?.full.size ?? pickAsset(target, this.deps.arch)?.size;
    return size && size > 0 && Number.isSafeInteger(size)
      ? { plan: "full", size }
      : null;
  }

  private async loadManifest(
    asset: ReleaseAsset,
    version: string,
    signal?: AbortSignal,
  ): Promise<UpdateManifest> {
    if (this.manifest?.version === version) return this.manifest;
    const timeout = AbortSignal.timeout(15_000);
    const response = await fetch(asset.url, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok)
      throw new ApiError(ERRORS.updateDownload, {
        detail: `manifest HTTP ${response.status}`,
      });
    const manifest = readManifest(await response.json());
    if (manifest?.version !== version || manifest.arch !== this.deps.arch)
      throw new ApiError(ERRORS.updateDownload, {
        detail: "invalid release manifest",
      });
    return manifest;
  }

  private async run(
    target: Release,
    manifestAsset: ReleaseAsset | undefined,
    legacyFull: ReleaseAsset | undefined,
    bundle: string,
    job: AbortController,
    resumeFull: boolean,
  ): Promise<void> {
    const { version } = target;
    try {
      const manifest = manifestAsset
        ? await this.loadManifest(manifestAsset, version, job.signal)
        : undefined;
      job.signal.throwIfAborted();
      const patch = resumeFull ? undefined : this.patch(target, manifest);
      const full = manifest
        ? target.assets.find((asset) => asset.name === manifest.full.name)
        : legacyFull;
      this.cleanOtherParts(version);
      let fallback = false;
      if (patch && manifest) {
        try {
          await this.installPackage(
            version,
            "patch",
            patch,
            manifest,
            bundle,
            job.signal,
          );
        } catch (err) {
          job.signal.throwIfAborted();
          // 没有整包可退时优先报告小包本身的错误。
          if (!full) throw err;
          removeCached(this.partPath(version, "patch"));
          console.warn("update: patch failed, falling back to full", err);
          fallback = true;
        }
      }
      if (!patch || fallback) {
        if (!full) {
          this.fail(version, this.noAsset(version));
          return;
        }
        await this.installPackage(
          version,
          "full",
          full,
          manifest,
          bundle,
          job.signal,
          fallback,
        );
      }
      this.discardParts(version);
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
      this.fail(version, toMsg(err, ERRORS.updateDownload));
    } finally {
      this.job = undefined;
      if (job.signal.reason === DISCARD) this.discardParts(version);
    }
  }

  private async installPackage(
    version: string,
    plan: Plan,
    asset: ReleaseAsset,
    manifest: UpdateManifest | undefined,
    bundle: string,
    signal: AbortSignal,
    fallback = false,
  ): Promise<void> {
    const part = this.partPath(version, plan);
    const dir = `${part}.unpacked`;
    const metadata = plan === "patch" ? manifest?.app : manifest?.full;
    const size = metadata?.size ?? asset.size;
    const downloading = msg(
      fallback ? "update.progress.fallbackFull" : "update.progress.downloading",
    );
    this.plan = plan;
    this.samples = [];
    this.setProgress({
      phase: "downloading",
      downloaded: sizeOf(part),
      total: size,
      speed: 0,
      message: downloading,
    });
    await download(asset.url, part, {
      stallMs: STALL_MS,
      maxRetries: 5,
      backoffMs: 3_000,
      signal,
      onProgress: (downloaded, total) =>
        this.onBytes(downloaded, size || total, downloading),
      onReconnect: () =>
        this.setProgress({ message: msg("update.progress.reconnecting") }),
    });
    if (metadata) await verifyChecksum(part, metadata.sha256, signal);
    signal.throwIfAborted();
    this.setProgress({
      phase: "unpacking",
      message: msg("update.progress.unpacking"),
      speed: 0,
    });
    try {
      const fresh =
        plan === "patch" ? await unpackApp(part, dir) : await unpack(part, dir);
      this.setProgress({
        phase: "installing",
        message: msg("update.progress.installing"),
      });
      if (plan === "patch")
        await replaceApp(fresh, bundle, version, this.deps.signBundle);
      else await replace(fresh, bundle);
    } finally {
      removeCached(dir);
    }
  }

  private discardParts(version: string): void {
    removeCached(this.partPath(version, "patch"));
    removeCached(this.partPath(version, "full"));
  }

  /** 要装的那一版：最新的、比当前新的 */
  private target(): Release | undefined {
    const latest = this.releases[0];
    return latest && this.info.pending[0]?.version === latest.version
      ? latest
      : undefined;
  }

  private partPath(version: string, plan: Plan): string {
    return path.join(
      this.deps.cacheDir ?? "",
      plan === "patch"
        ? `Deskmate-${version}-${this.deps.arch}-app.tar.gz.part`
        : `Deskmate-${version}-${this.deps.arch}.zip`,
    );
  }

  /** 上次暂停或重启前没下完的：显示成「已暂停」，带上下到哪了 */
  private notePausedPart(): void {
    const target = this.target();
    if (!target || this.progress.phase !== "idle" || !this.deps.cacheDir)
      return;
    const patch = target.assets.find(
      (asset) => asset.name === `Deskmate-${target.version}-app.tar.gz`,
    );
    const patchSize = patch
      ? sizeOf(this.partPath(target.version, "patch"))
      : 0;
    const fullSize = sizeOf(this.partPath(target.version, "full"));
    if (!patchSize && !fullSize) return;
    this.plan = fullSize ? "full" : "patch";
    const size = fullSize || patchSize;
    const asset = fullSize ? pickAsset(target, this.deps.arch) : patch;
    const total = asset?.size ?? 0;
    this.setProgress({
      phase: "paused",
      version: target.version,
      downloaded: size,
      total,
      message: msg("update.progress.leftover"),
    });
  }

  /** 目标版本换了，别的版本留下的半截再也用不上 */
  private cleanOtherParts(version: string): void {
    const dir = this.deps.cacheDir;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    const keep = [
      this.partPath(version, "patch"),
      this.partPath(version, "full"),
    ];
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      if (!keep.includes(file))
        fs.rmSync(file, { recursive: true, force: true });
    }
  }

  /** 记字节数、算最近 3 秒的平均速度；最多每 250ms 通知一次页面 */
  private onBytes(downloaded: number, total: number, message: Msg): void {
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
      message,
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
    if (patch.phase === "idle") this.plan = null;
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

async function verifyChecksum(
  part: string,
  expected: string,
  signal: AbortSignal,
): Promise<void> {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(part, { signal }))
    hash.update(chunk);
  if (hash.digest("hex") !== expected) {
    fs.rmSync(part, { force: true });
    throw new ApiError(ERRORS.updateChecksum);
  }
}

function removeCached(file: string): void {
  try {
    fs.rmSync(file, { recursive: true, force: true });
  } catch (err) {
    console.warn("update: cache cleanup", err);
  }
}
