import { GitCommitHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PushCommit } from "../../../../server/src/contract/workspace-push.ts";
import { useT } from "../../i18n/use-t.ts";
import { extraPushCount, formatPushCount, formatRelativeCommitTime, shortCommitOid } from "../../lib/workspace-push.ts";
import { Tip } from "../tooltip.tsx";

interface PushCommitListProps {
  commits: readonly PushCommit[];
  total: number;
  nowSec: number;
  compact: boolean;
}

/**
 * 推送确认框左栏：即将推到远端的提交列表。
 * 每条展示提交说明、7 位短提交号、作者与紧凑时间；超过预览上限时在末尾注明「另有 N 个」。
 */
export function PushCommitList({ commits, total, nowSec, compact }: PushCommitListProps) {
  const { t } = useT();
  const extra = extraPushCount(total, commits.length);
  const totalLabel = formatPushCount(total);

  const renderTime = (unixSec: number) => {
    const parts = formatRelativeCommitTime(unixSec, nowSec);
    switch (parts.kind) {
      case "justNow":
        return t("plugins:workspace.push.timeJustNow");
      case "minutes":
        return t("plugins:workspace.push.timeMinutes", { count: parts.count });
      case "hours":
        return t("plugins:workspace.push.timeHours", { count: parts.count });
      case "days":
        return t("plugins:workspace.push.timeDays", { count: parts.count });
      case "date":
        return parts.text;
    }
  };

  return (
    <section
      data-push-commits-pane=""
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
      aria-label={t("plugins:workspace.push.commitsTitle")}
    >
      {!compact ? (
        <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border px-3.5">
          <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
            <GitCommitHorizontal className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span>{t("plugins:workspace.push.commitsTitle")}</span>
          </span>
          <span
            data-push-commit-count={String(total)}
            className="shrink-0 rounded-full bg-secondary px-2 py-0.5 font-mono text-caption text-muted-foreground tabular-nums"
          >
            {t("plugins:workspace.push.commitsCount", { count: totalLabel })}
          </span>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {commits.length === 0 ? (
          <div className="flex h-full items-center justify-center px-4 py-8 text-xs text-muted-foreground">
            {t("plugins:workspace.push.commitsEmpty")}
          </div>
        ) : (
          <ul className="m-0 flex list-none flex-col divide-y divide-border/70 p-0">
            {commits.map((commit) => {
              const shortHash = shortCommitOid(commit.oid);
              return (
                <li
                  key={commit.oid}
                  data-push-commit={commit.oid}
                  className={cn(
                    "flex flex-col gap-0.5 px-3.5 transition-colors duration-(--dur-1) hover:bg-secondary/45",
                    compact ? "py-2.5" : "py-2",
                  )}
                >
                  <Tip label={commit.subject}>
                    <span className="truncate text-xs leading-snug font-medium text-foreground">{commit.subject}</span>
                  </Tip>
                  <div className="flex min-w-0 items-center gap-2 text-caption text-muted-foreground">
                    <Tip label={commit.oid}>
                      <code className="shrink-0 font-mono text-2xs text-primary-text tabular-nums">{shortHash}</code>
                    </Tip>
                    <Tip label={commit.author}>
                      <span className="min-w-0 truncate">{commit.author}</span>
                    </Tip>
                    <span className="ml-auto shrink-0 tabular-nums">{renderTime(commit.time)}</span>
                  </div>
                </li>
              );
            })}
            {extra > 0 ? (
              <li
                data-push-commits-extra={String(extra)}
                className="px-3.5 py-2.5 text-center text-caption text-muted-foreground"
              >
                {t("plugins:workspace.push.commitsExtra", { count: formatPushCount(extra) })}
              </li>
            ) : null}
          </ul>
        )}
      </div>
    </section>
  );
}
