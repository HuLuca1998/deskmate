import { Download, Info, Pause, Play, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { UpdateState } from "../../../../server/src/contract/update-state.ts";
import { useSessions } from "../../hooks/use-chat.ts";
import { type Translate, useT } from "../../i18n/use-t.ts";
import { Tip } from "../tooltip.tsx";
import { formatApplySummary, type UpdatePlan } from "./about-update.ts";
import type { SettingItem, SettingsEnv, SettingsSection } from "./sections.ts";
import { UpdateDot } from "./update-dot.tsx";

/**
 * 「关于与更新」（照 acpp 的设置页，见 docs/adr-006-版本与更新.md）：
 * 版本号、检查更新、当前版本到最新版本之间每一版的说明、更新并重启和进度。
 */

const PLAN_BADGE: Record<UpdatePlan, string> = {
  patch: "bg-info-soft text-info ring-1 ring-inset ring-info-border",
  full: "bg-warn-soft text-warn ring-1 ring-inset ring-warn-border",
};

function when(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

/** 检查那一行的说明：现在是什么情况 */
function checkNote(s: UpdateState | undefined, t: Translate, locale: string): string {
  if (!s) return t("update:check.loading");
  const { info } = s;
  if (!info.repo) return t("update:check.unconfigured");
  if (info.checking) return t("update:check.checking");
  const last = info.checkedAt ? ` ${t("update:check.lastChecked", { when: when(info.checkedAt, locale) })}` : "";
  if (info.checkError)
    return t("update:check.failed", { error: t(`messages:${info.checkError.key}`, info.checkError.params) }) + last;
  if (!info.checkedAt) return t("update:check.idle", { repo: info.repo });
  if (info.hasUpdate) return t("update:check.available", { version: info.latestVersion }) + last;
  return t("update:check.latest") + last;
}

function IconAction(props: {
  icon: React.ReactNode;
  label: string;
  onClick(): void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <Tip label={props.label}>
      <Button
        variant={props.danger ? "destructive" : "secondary"}
        size="icon-sm"
        aria-label={props.label}
        disabled={props.disabled}
        onClick={props.onClick}
        className="dm-touch-target rounded-md"
      >
        {props.icon}
      </Button>
    </Tip>
  );
}

function CheckControl({ env }: { env: SettingsEnv }) {
  const { t, locale } = useT();
  const s = env.update?.state;
  return (
    <div className="flex max-w-[60%] items-center gap-3.5">
      <small className="flex-1 text-right text-xs leading-[1.45] text-muted-foreground">
        {checkNote(s, t, locale)}
      </small>
      <IconAction
        icon={<RefreshCw />}
        label={t("update:check.action")}
        disabled={!s?.info.repo || s.info.checking}
        onClick={() => env.update?.check()}
      />
    </div>
  );
}

function ApplyControl({ env }: { env: SettingsEnv }) {
  const { t } = useT();
  const sessions = useSessions();
  const u = env.update;
  const s = u?.state;
  if (!u || !s) return null;
  const p = s.progress;
  const summary = formatApplySummary(s, t);
  const downloading = p.phase === "downloading" || p.phase === "paused";
  const ratio = downloading ? (p.total > 0 ? Math.min(1, p.downloaded / p.total) : 0) : 1;
  const busy = p.phase !== "idle" && p.phase !== "failed";
  // 正在跑、在等主人的对话：重启会让它们停下，先说一声
  const running = (sessions ?? []).filter((x) => x.status === "running" || x.status === "waiting").length;
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-3.5">
        <div
          data-update-apply-note
          data-update-plan={summary.plan ?? undefined}
          className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1"
        >
          {summary.plan && summary.badge ? (
            <span
              data-update-plan-badge={summary.plan}
              className={cn(
                "shrink-0 rounded-full px-2 py-0.5 text-caption leading-none font-medium",
                PLAN_BADGE[summary.plan],
              )}
            >
              {summary.badge}
            </span>
          ) : null}
          <small className="min-w-0 text-xs leading-[1.45] text-muted-foreground tabular-nums">{summary.text}</small>
        </div>
        {p.phase === "downloading" ? (
          <IconAction icon={<Pause />} label={t("update:apply.pause")} onClick={u.pause} />
        ) : p.phase === "paused" ? (
          <div className="flex items-center gap-1.5">
            <IconAction icon={<Play />} label={t("update:apply.resume")} onClick={u.apply} />
            <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
            <IconAction icon={<Trash2 />} label={t("update:apply.discard")} onClick={u.discard} danger />
          </div>
        ) : (
          // 会重启整个应用，是让主人拍板后果的按钮：写字（06-ui §5.3，找茬外壳 #6）
          <Button
            variant="default"
            size="sm"
            data-update-apply=""
            disabled={busy || !s.info.canApply}
            onClick={u.apply}
            className="dm-touch-target shrink-0 rounded-md"
          >
            <Download />
            {t("update:apply.action")}
          </Button>
        )}
      </div>
      {running > 0 && s.info.canApply && (p.phase === "idle" || p.phase === "failed") ? (
        <p data-update-running-warn="" className="m-0 text-caption leading-snug text-warn">
          {t("update:apply.runningWarn", { count: running })}
        </p>
      ) : null}
      {p.phase === "idle" || p.phase === "failed" ? null : (
        <div
          className="h-1 overflow-hidden rounded-sm bg-secondary"
          role="progressbar"
          aria-valuenow={Math.round(ratio * 100)}
        >
          {/* 进度条只动 transform（docs/rules/08-motion.md §1） */}
          <i
            className="block h-full origin-left bg-primary transition-transform duration-(--dur-2) ease-out-soft"
            style={{ transform: `scaleX(${ratio})` }}
          />
        </div>
      )}
    </div>
  );
}

function Notes({ env }: { env: SettingsEnv }) {
  const { t } = useT();
  const info = env.update?.state?.info;
  if (!info) return null;
  return (
    <div className="flex max-h-[260px] flex-col gap-2.5 overflow-y-auto rounded-md bg-secondary px-3 py-2.5">
      {info.pending.map((n) => (
        <section key={n.version}>
          <b className="font-mono text-xs">{n.version}</b>
          <pre className="mt-1 mb-0 font-sans text-xs leading-normal whitespace-pre-wrap text-muted-foreground select-text">
            {n.notes || t("update:notes.empty")}
          </pre>
        </section>
      ))}
      {info.pendingMore > 0 ? (
        <small className="text-xs text-muted-foreground">{t("update:notes.more", { count: info.pendingMore })}</small>
      ) : null}
    </div>
  );
}

const state = (env: SettingsEnv) => env.update?.state;

const ITEMS: SettingItem[] = [
  {
    id: "version",
    name: "update:version.name",
    note: "update:version.note",
    control: (env) => (
      <span className="font-mono text-body tabular-nums">{state(env)?.info.currentVersion ?? "—"}</span>
    ),
  },
  {
    id: "check",
    name: "update:check.name",
    note: "update:check.note",
    control: (env) => <CheckControl env={env} />,
  },
  {
    id: "notes",
    name: "update:notes.name",
    note: "update:notes.note",
    block: true,
    visible: (env) => (state(env)?.info.pending.length ?? 0) > 0,
    control: (env) => <Notes env={env} />,
  },
  {
    id: "apply",
    name: "update:apply.name",
    note: "update:apply.note",
    block: true,
    visible: (env) => state(env)?.info.hasUpdate === true,
    control: (env) => <ApplyControl env={env} />,
  },
];

export const ABOUT_SECTION: SettingsSection = {
  id: "about",
  title: "settings:section.about",
  icon: <Info />,
  badge: <UpdateDot className="ml-auto" />,
  items: ITEMS,
};
