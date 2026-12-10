import { FileDiff, X } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { ReceiptState } from "../../../../server/src/contract/chat/events.ts";
import type { Receipt, ReceiptChange } from "../../../../server/src/contract/chat/tool-views.ts";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { changeKind, diffLineStats, diffLines, isMultilineChange } from "./tool-views.ts";

/**
 * 回执「看改动」弹窗（adr-027 §6.2、adr-028 §3）：
 * 按 receipt.changes 逐项列出改动前后；正文这类多行字段逐行标出增删；新建的只有「改动后」。
 * 颜色全部取自主题改动色变量（--diff-add / --diff-del / --diff-mod），不写死色值。
 */

function MultilineDiff({ before, after }: { before: string; after: string }) {
  const lines = useMemo(() => diffLines(before, after), [before, after]);
  return (
    <div className="max-h-64 overflow-auto font-mono text-caption leading-[1.6] select-text">
      {lines.map((line, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: 单次 diff 结果静态展示，行号即身份
          key={i}
          className={cn(
            "flex gap-2 px-3 py-px",
            line.kind === "add" && "bg-diff-add-bg",
            line.kind === "del" && "bg-diff-del-bg",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "w-3 shrink-0 select-none text-center font-medium",
              line.kind === "add" && "text-diff-add",
              line.kind === "del" && "text-diff-del",
              line.kind === "same" && "text-muted-foreground/50",
            )}
          >
            {line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}
          </span>
          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-foreground">{line.text || " "}</span>
        </div>
      ))}
    </div>
  );
}

function SingleSideBlock({ text, kind }: { text: string; kind: "add" | "del" | "same" }) {
  const lines = useMemo(() => text.replace(/\r\n|\r/g, "\n").split("\n"), [text]);
  const isMulti = lines.length > 1;
  if (isMulti) {
    return (
      <div className="max-h-64 overflow-auto font-mono text-caption leading-[1.6] select-text">
        {lines.map((line, i) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: 静态逐行展示，行号即身份
            key={i}
            className={cn(
              "flex gap-2 px-3 py-px",
              kind === "add" && "bg-diff-add-bg",
              kind === "del" && "bg-diff-del-bg",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "w-3 shrink-0 select-none text-center font-medium",
                kind === "add" && "text-diff-add",
                kind === "del" && "text-diff-del",
                kind === "same" && "text-muted-foreground/50",
              )}
            >
              {kind === "add" ? "+" : kind === "del" ? "−" : " "}
            </span>
            <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-foreground">{line || " "}</span>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div
      className={cn(
        "flex items-start gap-2 px-3 py-2 text-xs leading-relaxed select-text",
        kind === "add" && "bg-diff-add-bg",
        kind === "del" && "bg-diff-del-bg",
      )}
    >
      {kind !== "same" ? (
        <span
          aria-hidden
          className={cn(
            "mt-px w-3 shrink-0 select-none text-center font-mono font-medium",
            kind === "add" ? "text-diff-add" : "text-diff-del",
          )}
        >
          {kind === "add" ? "+" : "−"}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-foreground">{text}</span>
    </div>
  );
}

const KIND_BADGE = {
  added: "bg-diff-add-bg text-diff-add",
  removed: "bg-diff-del-bg text-diff-del",
  changed: "bg-diff-mod-bg text-diff-mod",
  unchanged: "bg-secondary text-muted-foreground",
} as const;

function ChangeCard({ change }: { change: ReceiptChange }) {
  const { t } = useT();
  const kind = changeKind(change);
  const multiline = isMultilineChange(change);
  const stats = useMemo(() => {
    if (kind !== "changed" || !multiline) return undefined;
    return diffLineStats(diffLines(change.before ?? "", change.after ?? ""));
  }, [change.after, change.before, kind, multiline]);

  return (
    <section data-receipt-change="" className="overflow-hidden rounded-lg bg-secondary/25 ring-1 ring-border">
      <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-secondary/45 px-3 py-1.5">
        <span className="min-w-0 truncate text-xs font-medium text-foreground">{change.label}</span>
        <div className="flex shrink-0 items-center gap-1.5">
          {stats ? (
            <span className="font-mono text-2xs tabular-nums">
              {stats.added > 0 ? <span className="text-diff-add">+{stats.added}</span> : null}
              {stats.removed > 0 ? <span className="ml-1 text-diff-del">−{stats.removed}</span> : null}
            </span>
          ) : null}
          <span className={cn("rounded-full px-1.5 py-px text-2xs font-medium", KIND_BADGE[kind])}>
            {t(`chat:tool.receipt.${kind}`)}
          </span>
        </div>
      </div>

      {kind === "added" && change.after !== undefined ? (
        <SingleSideBlock text={change.after} kind="add" />
      ) : kind === "removed" && change.before !== undefined ? (
        <SingleSideBlock text={change.before} kind="del" />
      ) : kind === "unchanged" ? (
        <SingleSideBlock text={change.after ?? change.before ?? ""} kind="same" />
      ) : multiline ? (
        <MultilineDiff before={change.before ?? ""} after={change.after ?? ""} />
      ) : (
        <div className="divide-y divide-border/60">
          <div className="flex items-baseline gap-2 bg-diff-del-bg px-3 py-1.5 text-xs select-text">
            <span className="shrink-0 text-2xs font-medium text-diff-del">{t("chat:tool.receipt.before")}</span>
            <span className="min-w-0 flex-1 break-words text-foreground">{change.before}</span>
          </div>
          <div className="flex items-baseline gap-2 bg-diff-add-bg px-3 py-1.5 text-xs select-text">
            <span className="shrink-0 text-2xs font-medium text-diff-add">{t("chat:tool.receipt.after")}</span>
            <span className="min-w-0 flex-1 break-words text-foreground">{change.after}</span>
          </div>
        </div>
      )}
    </section>
  );
}

export function ReceiptDiffDialog({
  open,
  onOpenChange,
  receipt,
  state,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  receipt: Receipt;
  state?: ReceiptState;
}) {
  const { t } = useT();
  const isUndone = state === "undone";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        data-receipt-diff-dialog=""
        className="w-[calc(100%-1.5rem)] max-w-xl gap-3 p-4 shadow-dialog ring-border-strong sm:max-w-xl"
      >
        <DialogHeader className="gap-1">
          <div className="flex items-start gap-2.5">
            <span
              className={cn(
                "grid size-8 shrink-0 place-items-center rounded-lg ring-1 ring-inset",
                isUndone
                  ? "bg-warn-soft text-warn ring-warn-border"
                  : "bg-primary-soft text-primary-text ring-primary-border",
              )}
            >
              <FileDiff className="size-4" aria-hidden />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <DialogTitle className="text-body font-semibold leading-snug text-foreground">
                {receipt.title}
              </DialogTitle>
              <DialogDescription className="flex flex-wrap items-center gap-1.5 text-caption">
                {receipt.scope ? (
                  <span className="rounded-full bg-secondary px-1.5 py-px text-2xs font-medium text-muted-foreground ring-1 ring-inset ring-border">
                    {receipt.scope}
                  </span>
                ) : null}
                {isUndone ? (
                  <span className="rounded-full bg-warn-soft px-1.5 py-px text-2xs font-medium text-warn ring-1 ring-inset ring-warn-border">
                    {t("chat:tool.receipt.undone")}
                  </span>
                ) : null}
                <span>{t("chat:tool.receipt.changesCount", { count: receipt.changes.length })}</span>
              </DialogDescription>
            </div>
            <Tip label={t("chat:tool.receipt.close")}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("chat:tool.receipt.close")}
                onClick={() => onOpenChange(false)}
                className="dm-touch-target shrink-0 rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <X />
              </Button>
            </Tip>
          </div>
        </DialogHeader>

        <div className="flex max-h-[65dvh] flex-col gap-2.5 overflow-y-auto overscroll-contain pr-0.5">
          {receipt.changes.length > 0 ? (
            receipt.changes.map((c, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 回执字段顺序固定
              <ChangeCard key={`${c.label}-${i}`} change={c} />
            ))
          ) : (
            <p className="m-0 py-6 text-center text-xs text-muted-foreground">{t("chat:tool.noDetail")}</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
