import { Check, ChevronDown, Copy, RefreshCw, RotateCcw, ScrollText, TriangleAlert } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DEFAULT_CUSTOM, resolveTheme } from "../../../../server/src/contract/theme/themes.ts";
import { useT } from "../../i18n/use-t.ts";
import { themeVars } from "../../lib/theme-vars.ts";
import type { FallbackProps } from "./error-boundary.tsx";
import type { Failure } from "./failure.ts";

/**
 * 面板与整窗的出错兜底画面（client/src/components/errors/error-boundary.tsx 用）。
 * 视觉沿用设置页（环境 / Codex）的克制卡片语言：柔和告警徽标、图标动作钮、默认收起的等宽诊断条与运行日志位置提示。
 */

const LOG_PATH = "~/.deskmate/logs/main.log";
const LOG_TAG = "[client]";
const DARK_QUERY = "(prefers-color-scheme: dark)";
const COPIED_MS = 1600;

function formatSummary(failure: Failure, empty: string): string {
  const detail = failure.message.trim();
  return detail ? `${failure.name}: ${detail}` : `${failure.name}: ${empty}`;
}

function formatReport(summary: string): string {
  return `${summary}\nLog: ${LOG_PATH} (${LOG_TAG})`;
}

/** 复制出错摘要与日志位置，并在短时间内切换成已复制勾号 */
function useCopyReport(summary: string): { copied: boolean; copy: () => void } {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = () => {
    void navigator.clipboard?.writeText(formatReport(summary)).then(
      () => {
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), COPIED_MS);
      },
      () => {
        // 剪贴板不可用时静默
      },
    );
  };
  return { copied, copy };
}

/**
 * 整窗首次渲染就抛错时，App 里的 useLook 还没来得及把主题变量写到 <html> 上；
 * 另外兜底显示期间系统明暗切换时也没有 useLook 接管。这里按系统明暗补齐默认方案（graphite），
 * 已有主题变量时保持原样，避免整窗掉回未配色的出厂样式（docs/rules/07-color.md）。
 */
function useFallbackTheme(): void {
  useLayoutEffect(() => {
    const html = document.documentElement;
    const query = window.matchMedia(DARK_QUERY);
    const apply = () => {
      const scheme = query.matches ? "dark" : "light";
      const theme = resolveTheme("graphite", scheme, DEFAULT_CUSTOM);
      for (const [name, value] of Object.entries(themeVars(theme))) html.style.setProperty(name, value);
      html.classList.toggle("dark", scheme === "dark");
    };
    if (!html.style.getPropertyValue("--window")) apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);
}

function LogHint({ className }: { className?: string }) {
  const { t } = useT();
  return (
    <div className={cn("flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground", className)}>
      <ScrollText className="size-3 shrink-0" aria-hidden />
      <span>{t("common:errors.logLabel")}</span>
      <code
        title={LOG_PATH}
        className="max-w-full truncate rounded bg-secondary/80 px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-foreground shadow-[inset_0_0_0_1px_var(--border)] select-text"
      >
        {LOG_PATH}
      </code>
      <code className="rounded bg-secondary/80 px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)] select-text">
        {LOG_TAG}
      </code>
    </div>
  );
}

/** 一个面板出错：只这一块显示出错、能重试，侧栏和别的面板照常；按面板宽度自适应（极窄图标栏 / 窄侧栏 / 宽内容面板） */
export function PanelFallback({ failure, reset }: FallbackProps) {
  const { t } = useT();
  const [expanded, setExpanded] = useState(false);
  const summary = formatSummary(failure, t("common:errors.noMessage"));
  const { copied, copy } = useCopyReport(summary);

  const title = t("common:errors.panelTitle");
  const hint = t("common:errors.panelHint");
  const retry = t("common:errors.retry");
  const copyLabel = t(copied ? "common:errors.copied" : "common:errors.copy");
  const detailsLabel = t(expanded ? "common:errors.hideDetails" : "common:errors.showDetails");

  return (
    <div
      role="alert"
      className={cn(
        "@container flex h-full w-full flex-col overflow-y-auto bg-background text-foreground [background-image:var(--panel-glow)]",
        // 运行中菜单侧栏出错时，它的分组已经挂了 data-menu（顶上 44px 归顶部栏、底色归 sidebar）
        "[[data-menu]_&]:mt-11 [[data-menu]_&]:h-[calc(100%-2.75rem)] [[data-menu]_&]:bg-sidebar [[data-menu]_&]:[background-image:none]",
      )}
    >
      <div className="flex min-h-full w-full items-center justify-center p-2.5 @[360px]:p-6">
        {/* 极窄态（如仅图标侧栏 < 120px）：只留徽标和重试图标钮，避免文字被挤成竖列 */}
        <div className="flex flex-col items-center gap-2.5 @[120px]:hidden">
          <span
            title={title}
            className="grid size-8 place-items-center rounded-lg bg-destructive/10 text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_24%,transparent)]"
          >
            <TriangleAlert className="size-4" aria-hidden />
          </span>
          <Button variant="default" size="icon-sm" title={retry} aria-label={retry} onClick={reset}>
            <RotateCcw />
          </Button>
        </div>

        {/* 窄侧栏（120–359px 竖排紧凑卡）与宽面板（≥ 360px 横排舒展卡） */}
        <div className="hidden w-full max-w-[460px] animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] overflow-hidden rounded-xl bg-card shadow-[inset_0_0_0_1px_var(--border)] motion-reduce:animate-none @[120px]:block @[360px]:rounded-2xl">
          <div className="flex flex-col items-center gap-2.5 px-3.5 py-4 text-center @[360px]:flex-row @[360px]:items-start @[360px]:gap-3.5 @[360px]:px-5 @[360px]:py-4 @[360px]:text-left">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-destructive/10 text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_24%,transparent)] @[360px]:size-10">
              <TriangleAlert className="size-4 @[360px]:size-[18px]" aria-hidden />
            </span>

            <div className="min-w-0 flex-1 space-y-1">
              <p className="m-0 text-[13px] font-semibold tracking-[-0.01em] text-foreground @[360px]:text-[13.5px]">
                {title}
              </p>
              <p className="m-0 text-[11.5px] leading-relaxed text-muted-foreground @[360px]:text-xs">{hint}</p>
            </div>

            <div className="flex shrink-0 items-center justify-center gap-1.5 pt-0.5 @[360px]:justify-end">
              <Button variant="default" size="icon-sm" title={retry} aria-label={retry} onClick={reset}>
                <RotateCcw />
              </Button>
              <Button variant="secondary" size="icon-sm" title={copyLabel} aria-label={copyLabel} onClick={copy}>
                {copied ? <Check className="text-ok" /> : <Copy />}
              </Button>
            </div>
          </div>

          <div className="border-t border-border/60 bg-secondary/25 px-3 py-2 @[360px]:px-5 @[360px]:py-2.5">
            <div className="flex items-center gap-2">
              <i aria-hidden className="size-1.5 shrink-0 rounded-full bg-destructive" />
              <code
                title={summary}
                className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground select-text"
              >
                {summary}
              </code>
              <Button
                variant="ghost"
                size="icon-xs"
                title={detailsLabel}
                aria-label={detailsLabel}
                aria-expanded={expanded}
                onClick={() => setExpanded((open) => !open)}
                className="shrink-0 text-muted-foreground hover:text-foreground"
              >
                <ChevronDown
                  className={cn(
                    "size-3.5 transition-[transform,translate,scale] duration-(--dur-2) ease-(--ease-out-soft) motion-reduce:transition-none",
                    expanded && "rotate-180",
                  )}
                />
              </Button>
            </div>

            {expanded ? (
              <div className="mt-2 animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] space-y-2 motion-reduce:animate-none">
                <pre className="m-0 max-h-36 overflow-y-auto rounded-lg bg-background/80 px-2.5 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-foreground shadow-[inset_0_0_0_1px_var(--border)] select-text @[360px]:px-3 @[360px]:py-2.5">
                  {summary}
                </pre>
                <LogHint className="@[360px]:hidden" />
              </div>
            ) : null}

            <LogHint className="mt-2 hidden border-t border-border/50 pt-2 @[360px]:flex" />
          </div>
        </div>
      </div>
    </div>
  );
}

/** 整个窗口出错（面板之外的地方，比如外壳本身）：顶部保留 44px 拖动区避开红绿灯，居中给出重新加载与诊断信息 */
export function RootFallback({ failure }: FallbackProps) {
  useFallbackTheme();
  const { t } = useT();
  const [expanded, setExpanded] = useState(false);
  const summary = formatSummary(failure, t("common:errors.noMessage"));
  const { copied, copy } = useCopyReport(summary);

  const reload = t("common:errors.reload");
  const copyLabel = t(copied ? "common:errors.copied" : "common:errors.copy");
  const detailsLabel = t(expanded ? "common:errors.hideDetails" : "common:errors.showDetails");

  return (
    <div
      role="alert"
      className="flex h-screen flex-col overflow-hidden bg-background text-foreground [background:var(--app-bg)]"
    >
      {/* 顶上 44px 留给红绿灯与窗口拖动（titleBarStyle: hidden，左右避开 86px 红绿灯区） */}
      <header className="flex h-11 shrink-0 items-center justify-center border-b border-border/60 bg-background/70 px-[86px] [-webkit-app-region:drag]">
        <span className="text-xs font-medium tracking-[-0.01em] text-muted-foreground">Deskmate</span>
      </header>

      <main className="flex flex-1 flex-col items-center justify-center overflow-y-auto p-5 [background-image:var(--panel-glow)] sm:p-8">
        <div className="w-full max-w-[480px] animate-[enter-rise_var(--dur-3)_var(--ease-out-soft)_backwards] overflow-hidden rounded-2xl bg-card shadow-[inset_0_0_0_1px_var(--border),var(--shadow-dialog)] motion-reduce:animate-none">
          <div className="flex items-start gap-4 px-5 py-5 sm:px-6">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-destructive/10 text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_24%,transparent)]">
              <TriangleAlert className="size-5" aria-hidden />
            </span>

            <div className="min-w-0 flex-1 space-y-1">
              <h1 className="m-0 text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                {t("common:errors.rootTitle")}
              </h1>
              <p className="m-0 text-xs leading-relaxed text-muted-foreground">{t("common:errors.rootHint")}</p>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
              <Button
                variant="default"
                size="icon"
                title={reload}
                aria-label={reload}
                onClick={() => location.reload()}
              >
                <RefreshCw />
              </Button>
              <Button variant="secondary" size="icon" title={copyLabel} aria-label={copyLabel} onClick={copy}>
                {copied ? <Check className="text-ok" /> : <Copy />}
              </Button>
            </div>
          </div>

          <div className="border-t border-border/60 bg-secondary/25 px-5 py-3 sm:px-6">
            <div className="flex items-center gap-2">
              <i aria-hidden className="size-1.5 shrink-0 rounded-full bg-destructive" />
              <code
                title={summary}
                className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted-foreground select-text"
              >
                {summary}
              </code>
              <Button
                variant="ghost"
                size="icon-xs"
                title={detailsLabel}
                aria-label={detailsLabel}
                aria-expanded={expanded}
                onClick={() => setExpanded((open) => !open)}
                className="shrink-0 text-muted-foreground hover:text-foreground"
              >
                <ChevronDown
                  className={cn(
                    "size-3.5 transition-[transform,translate,scale] duration-(--dur-2) ease-(--ease-out-soft) motion-reduce:transition-none",
                    expanded && "rotate-180",
                  )}
                />
              </Button>
            </div>

            {expanded ? (
              <pre className="mt-2.5 mb-0 max-h-44 animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] overflow-y-auto rounded-lg bg-background/80 px-3 py-2.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap break-words text-foreground shadow-[inset_0_0_0_1px_var(--border)] select-text motion-reduce:animate-none">
                {summary}
              </pre>
            ) : null}

            <LogHint className="mt-2.5 border-t border-border/50 pt-2.5" />
          </div>
        </div>
      </main>
    </div>
  );
}
