import { Check, Copy, Lock, RefreshCw, ShieldCheck, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { CodexView } from "../../../../../server/src/contract/codex.ts";
import { useCodex } from "../../../hooks/use-codex.ts";
import { useT } from "../../../i18n/use-t.ts";
import { AgentIconById } from "../../agent-icon.tsx";
import { Tip } from "../../tooltip.tsx";
import { codexNeedsAttention, tildeDir } from "./codex-view.ts";

/**
 * 「Codex」页顶部总览卡（product.md 第 92 条）：
 * 一眼说明改的是本机哪个目录的配置文件、终端里的 codex 同步生效、写前留 .bak，
 * 并列出 config.toml / auth.json / 模型表读取状态，异常时在卡下给出明确提示。
 */

function fileDotClass(state: CodexView["config"]): string {
  if (state === "ok") return "bg-ok";
  if (state === "unreadable") return "bg-destructive";
  return "bg-muted-foreground/50";
}

function catalogStatus(codex: CodexView, t: ReturnType<typeof useT>["t"]): { dot: string; text: string } {
  const { source, state } = codex.catalog;
  if (source === "catalog") {
    if (state === "ok") {
      return { dot: "bg-ok", text: t("settings:codex.catalog.fromFile", { count: codex.models.length }) };
    }
    if (state === "missing") {
      return { dot: "bg-warn", text: t("settings:codex.catalog.missingFile") };
    }
    return { dot: "bg-warn", text: t("settings:codex.catalog.unreadable") };
  }
  if (source === "cache" && state === "ok") {
    return { dot: "bg-ok", text: t("settings:codex.catalog.fromCache", { count: codex.models.length }) };
  }
  return { dot: "bg-muted-foreground/50", text: t("settings:codex.catalog.none") };
}

export function CodexHeader() {
  const { t } = useT();
  const { codex, loading, reload } = useCodex();
  const [copied, setCopied] = useState(false);
  const [reloading, setReloading] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const warn = codexNeedsAttention(codex);
  const displayDir = codex ? tildeDir(codex.dir) : "~/.codex";

  const copyDir = () => {
    if (!codex) return;
    void navigator.clipboard.writeText(codex.dir).then(
      () => {
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1500);
      },
      () => {
        // 剪贴板不可用时静默
      },
    );
  };

  const handleReload = () => {
    setReloading(true);
    void reload().finally(() => setReloading(false));
  };

  const copyLabel = t(copied ? "settings:codex.header.copiedDir" : "settings:codex.header.copyDir");
  const reloadLabel = t("settings:codex.header.reload");
  const catalog = codex ? catalogStatus(codex, t) : undefined;

  return (
    <div className="flex flex-col gap-2.5">
      <div className="overflow-hidden rounded-xl bg-group shadow-[inset_0_0_0_1px_var(--group-ring)]">
        <div className="flex items-center gap-3 px-4 py-3">
          <span
            className={cn(
              "grid size-9 shrink-0 place-items-center rounded-lg shadow-[inset_0_0_0_1px_var(--border)]",
              warn
                ? "bg-warn/14 text-warn shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--warn)_28%,transparent)]"
                : "bg-ok/12 text-ok shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ok)_24%,transparent)]",
            )}
          >
            {warn ? <TriangleAlert className="size-4" aria-hidden /> : <AgentIconById id="codex" className="size-4" />}
          </span>

          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <b className="text-body font-semibold text-foreground">{t("settings:codex.header.title")}</b>
              <Tip label={codex?.dir}>
                <code className="max-w-[280px] truncate rounded-md bg-secondary/80 px-1.5 py-0.5 font-mono text-2xs leading-none text-foreground/85 shadow-[inset_0_0_0_1px_var(--border)] select-text">
                  {displayDir}
                </code>
              </Tip>
              {codex ? (
                <Tip label={copyLabel}>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={copyLabel}
                    onClick={copyDir}
                    className="dm-touch-target rounded-sm text-muted-foreground hover:text-foreground"
                  >
                    {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
                  </Button>
                </Tip>
              ) : null}
            </div>
            <small className="flex items-center gap-1.5 text-caption leading-snug text-muted-foreground">
              <ShieldCheck className="size-3 shrink-0 opacity-80" aria-hidden />
              <span>{t("settings:codex.header.note")}</span>
            </small>
          </div>

          <Tip label={reloadLabel}>
            <Button
              size="icon-sm"
              variant="secondary"
              aria-label={reloadLabel}
              aria-busy={loading || reloading || undefined}
              disabled={loading || reloading}
              onClick={handleReload}
              className="dm-touch-target rounded-md"
            >
              <RefreshCw className={cn((loading || reloading) && "animate-spin")} />
            </Button>
          </Tip>
        </div>

        {codex ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/60 bg-secondary/25 px-4 py-2 text-caption text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <i aria-hidden className={cn("size-1.5 rounded-full", fileDotClass(codex.config))} />
              <code className="font-mono text-caption text-foreground/85">config.toml</code>
              <span className={cn(codex.config === "unreadable" && "font-medium text-destructive")}>
                {t(`settings:codex.file.${codex.config}`)}
              </span>
            </span>

            <span className="inline-flex items-center gap-1.5">
              <i aria-hidden className={cn("size-1.5 rounded-full", fileDotClass(codex.auth))} />
              <code className="font-mono text-caption text-foreground/85">auth.json</code>
              <span className={cn(codex.auth === "unreadable" && "font-medium text-destructive")}>
                {t(`settings:codex.file.${codex.auth}`)}
              </span>
            </span>

            {catalog ? (
              <span className="inline-flex items-center gap-1.5">
                <i aria-hidden className={cn("size-1.5 rounded-full", catalog.dot)} />
                <span>{catalog.text}</span>
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {codex?.config === "unreadable" ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_25%,transparent)]"
        >
          <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
          <span>{t("settings:codex.header.configUnreadable")}</span>
        </div>
      ) : null}

      {codex && codex.locked.length > 0 ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl bg-warn/10 px-3.5 py-2.5 text-xs text-warn shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--warn)_28%,transparent)]"
        >
          <Lock className="size-3.5 shrink-0" aria-hidden />
          <span>{t("settings:codex.header.lockedNotice")}</span>
        </div>
      ) : null}
    </div>
  );
}
