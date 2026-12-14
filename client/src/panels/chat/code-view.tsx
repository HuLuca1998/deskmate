import type { ReactNode } from "react";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@/components/ui/code-block";
import { useHighlightedCode } from "@/hooks/use-highlighted-code";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import { CopyButton } from "./markdown-view.tsx";

/**
 * 对话里所有「一段代码」的样子（AI Elements 的 CodeBlock，product.md 第 142 条）：正文里的代码块、命令和它的输出、改动的内容。
 * 语法高亮用 shiki，颜色走主题变量（lib/highlighter.tsx）；认不出的语言原样画。
 */

const EXT: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  json: "json",
  css: "css",
  html: "html",
  md: "markdown",
  py: "python",
  sql: "sql",
  yml: "yaml",
  yaml: "yaml",
  sh: "bash",
  zsh: "bash",
  bash: "bash",
  diff: "diff",
};

/** 从文件名猜语言（改动、读文件时用）；猜不出给 text */
export function langOfPath(path: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  return (ext && EXT[ext]) || "text";
}

/** 命令输出：带颜色控制符的按 ANSI 上色，别的原样 */
export const langOfOutput = (text: string) => (text.includes("\u001b[") ? "ansi" : "text");

export function CodeView({
  code,
  lang,
  title,
  size = "sm",
  variant = "default",
  wrap,
  lineNumbers,
  className,
  contentClassName,
  copyLabel,
  actions,
}: {
  code: string;
  lang: string;
  /** 头上一行（语言名、命令、文件名）；不给就不画头，复制钮浮在右上角 */
  title?: ReactNode;
  size?: "default" | "sm";
  variant?: "default" | "destructive";
  wrap?: boolean;
  lineNumbers?: boolean;
  className?: string;
  contentClassName?: string;
  copyLabel?: string;
  actions?: ReactNode;
}) {
  const { t } = useT();
  const lines = useHighlightedCode(code, lang);
  const copy = (
    <CodeBlockActions>
      {actions}
      <CopyButton text={code} label={copyLabel ?? t("chat:copyCode")} />
    </CodeBlockActions>
  );
  return (
    <CodeBlock size={size} variant={variant} className={cn("border-border bg-secondary/40", className)}>
      {title !== undefined ? (
        <CodeBlockHeader>
          <CodeBlockTitle className="font-mono font-normal text-muted-foreground">{title}</CodeBlockTitle>
          {copy}
        </CodeBlockHeader>
      ) : (
        copy
      )}
      <CodeBlockContent wrap={wrap} lineNumbers={lineNumbers} className={cn("select-text", contentClassName)}>
        {lines.map((line, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 行号就是身份，流式时只往后加
          <span key={i} data-slot="code-block-line" className="block min-h-lh">
            {line === "" ? "\n" : line}
          </span>
        ))}
      </CodeBlockContent>
    </CodeBlock>
  );
}
