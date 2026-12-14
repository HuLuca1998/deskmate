import type { ReactNode } from "react";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockHeader,
  CodeBlockLine,
  CodeBlockTitle,
} from "@/components/ui/code-block";
import { useHighlightedCode } from "@/hooks/use-highlighted-code";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import { diffLines } from "./chat-panels.ts";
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
  copyText,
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
  /** 复制钮复制的东西，默认就是 code（命令卡复制的是命令，不是输出） */
  copyText?: string;
  actions?: ReactNode;
}) {
  const { t } = useT();
  const lines = useHighlightedCode(code, lang);
  const copy = (
    <CodeBlockActions>
      {actions}
      <CopyButton text={copyText ?? code} label={copyLabel ?? t("chat:copyCode")} />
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

const LINE_VARIANT = { ctx: "default", add: "added", del: "removed" } as const;

/** 一处改动：只露改了的那一段，删的行红底「−」、加的行「+」，带行号和高亮（AI Elements CodeBlock 的 added / removed 行） */
export function DiffView({
  old,
  neu,
  path,
  className,
}: {
  old: string | null;
  neu: string;
  path: string;
  className?: string;
}) {
  const { t } = useT();
  const d = diffLines(old, neu);
  const lines = useHighlightedCode(d.lines.join("\n"), langOfPath(path));
  return (
    <CodeBlock size="sm" className={cn("border-border bg-secondary/40", className)}>
      <CodeBlockActions>
        <CopyButton text={neu} label={t("chat:copyCode")} />
      </CodeBlockActions>
      <CodeBlockContent lineNumbers startLine={d.start} className="max-h-72 select-text">
        {d.kinds.map((kind, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 行的位置就是身份
          <CodeBlockLine key={i} variant={LINE_VARIANT[kind]}>
            {lines[i] === "" ? undefined : lines[i]}
          </CodeBlockLine>
        ))}
      </CodeBlockContent>
    </CodeBlock>
  );
}
