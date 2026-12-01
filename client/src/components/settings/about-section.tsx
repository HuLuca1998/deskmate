import type { UpdateState } from "../../../../server/src/contract/update-state.ts";
import { IconButton } from "../icons/icons.tsx";
import type { SettingItem, SettingsEnv, SettingsSection } from "./sections.ts";

/**
 * 「关于与更新」（照 acpp 的设置页，见 docs/adr-006-版本与更新.md）：
 * 版本号、检查更新、当前版本到最新版本之间每一版的说明、更新并重启和进度。
 */

const MB = 1024 * 1024;
const mb = (bytes: number) => `${(bytes / MB).toFixed(1)} MB`;

function when(iso: string | null): string {
  if (!iso) return "";
  const t = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${t.getMonth() + 1} 月 ${t.getDate()} 日 ${pad(t.getHours())}:${pad(t.getMinutes())}`;
}

/** 检查那一行的说明：现在是什么情况 */
export function checkNote(s: UpdateState | undefined): string {
  if (!s) return "正在读取……";
  const { info } = s;
  if (!info.repo)
    return "未配置发布地址：这一版不是正式打包的，没有地方可以查新版本。";
  if (info.checking) return "正在检查……";
  const last = info.checkedAt ? `上次检查：${when(info.checkedAt)}。` : "";
  if (info.checkError) return `检查失败：${info.checkError}。${last}`;
  if (!info.checkedAt) return `发布地址 ${info.repo}，每天自动检查一次。`;
  if (info.hasUpdate) return `有新版本 ${info.latestVersion}。${last}`;
  return `已经是最新版本。${last}`;
}

/** 更新那一行的说明：开发态、下载进度、出错 */
export function applyNote(s: UpdateState): string {
  const { info, progress: p } = s;
  if (!info.canApply)
    return "开发版只提示有新版，不安装；装好的正式版才能一键更新。";
  if (p.phase === "failed")
    return `没装上：${p.error ?? "原因不明"}。再点一次重试，下载过的部分会接着用。`;
  if (p.phase === "downloading" || p.phase === "paused") {
    const size =
      p.total > 0 ? `${mb(p.downloaded)} / ${mb(p.total)}` : mb(p.downloaded);
    const speed =
      p.phase === "downloading" && p.speed > 0 ? ` · ${mb(p.speed)}/s` : "";
    return `${p.message} ${size}${speed}`;
  }
  if (p.phase !== "idle") return p.message;
  return `下载 ${info.latestVersion} 并替换现在这一版，装好后自动重启。`;
}

function ApplyControl({ env }: { env: SettingsEnv }) {
  const u = env.update;
  const s = u?.state;
  if (!u || !s) return null;
  const phase = s.progress.phase;
  if (phase === "downloading") {
    return <IconButton icon="pause" label="暂停下载" onClick={u.pause} />;
  }
  if (phase === "paused") {
    return (
      <div className="about-acts">
        <IconButton icon="play" label="接着下载" onClick={u.apply} />
        <IconButton icon="trash" label="放弃这次更新" onClick={u.discard} />
      </div>
    );
  }
  const busy = phase !== "idle" && phase !== "failed";
  return (
    <IconButton
      icon="restart"
      label="更新并重启"
      disabled={busy || !s.info.canApply}
      onClick={u.apply}
    />
  );
}

function Progress({ state }: { state: UpdateState }) {
  const p = state.progress;
  if (p.phase === "idle" || p.phase === "failed") return null;
  const done = p.phase === "downloading" || p.phase === "paused";
  const ratio = done
    ? p.total > 0
      ? Math.min(1, p.downloaded / p.total)
      : 0
    : 1;
  // 进度条只动 transform（docs/rules/08-motion.md §1）
  return (
    <div
      className="about-bar"
      role="progressbar"
      aria-valuenow={Math.round(ratio * 100)}
    >
      <i style={{ transform: `scaleX(${ratio})` }} />
    </div>
  );
}

const state = (env: SettingsEnv) => env.update?.state;

const ITEMS: SettingItem[] = [
  {
    id: "version",
    name: "版本",
    note: "现在用的这一版。",
    control: (env) => (
      <span className="about-version">
        {state(env)?.info.currentVersion ?? "—"}
      </span>
    ),
  },
  {
    id: "check",
    name: "检查更新",
    note: "到发布地址查有没有新版本；每天也会自动查一次。",
    control: (env) => {
      const s = state(env);
      return (
        <div className="about-check">
          <small>{checkNote(s)}</small>
          <IconButton
            icon="download"
            label="检查更新"
            disabled={!s?.info.repo || s.info.checking}
            onClick={() => env.update?.check()}
          />
        </div>
      );
    },
  },
  {
    id: "notes",
    name: "更新说明",
    note: "现在这一版到最新版之间，每一版改了什么。",
    block: true,
    visible: (env) => (state(env)?.info.pending.length ?? 0) > 0,
    control: (env) => {
      const info = state(env)?.info;
      if (!info) return null;
      return (
        <div className="about-notes">
          {info.pending.map((n) => (
            <section key={n.version}>
              <b>{n.version}</b>
              <pre>{n.notes || "（这一版没有写说明）"}</pre>
            </section>
          ))}
          {info.pendingMore > 0 ? (
            <small>还有 {info.pendingMore} 个更早的版本没列出来。</small>
          ) : null}
        </div>
      );
    },
  },
  {
    id: "apply",
    name: "更新并重启",
    note: "下载新版、替换、重启；下载可以暂停，断了会接着下。",
    block: true,
    visible: (env) => state(env)?.info.hasUpdate === true,
    control: (env) => {
      const s = state(env);
      if (!s) return null;
      return (
        <div className="about-apply">
          <div className="about-line">
            <small>{applyNote(s)}</small>
            <ApplyControl env={env} />
          </div>
          <Progress state={s} />
        </div>
      );
    },
  },
];

export const ABOUT_SECTION: SettingsSection = {
  id: "about",
  title: "关于与更新",
  icon: "info",
  items: ITEMS,
};
