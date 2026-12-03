import { Check, Copy } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import { type Block, type Inline, parseMarkdown, type TableAlign } from "./markdown.ts";

function renderInline(node: Inline, key: string): ReactNode {
  switch (node.kind) {
    case "text":
      return <Fragment key={key}>{node.text}</Fragment>;
    case "break":
      return <br key={key} />;
    case "code":
      return (
        <code
          key={key}
          className="rounded-md bg-secondary/85 px-1.5 py-[1px] font-mono text-[12px] text-foreground shadow-[inset_0_0_0_1px_var(--border)]"
        >
          {node.text}
        </code>
      );
    case "strong":
      return (
        <strong key={key} className="font-semibold text-foreground">
          {renderInlines(node.children, key)}
        </strong>
      );
    case "em":
      return (
        <em key={key} className="italic">
          {renderInlines(node.children, key)}
        </em>
      );
    case "strike":
      return (
        <del key={key} className="text-muted-foreground line-through">
          {renderInlines(node.children, key)}
        </del>
      );
    case "link":
      return (
        <a
          key={key}
          href={node.href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary underline decoration-primary/45 underline-offset-3 transition-colors duration-(--dur-1) hover:decoration-primary"
        >
          {node.text}
        </a>
      );
  }
}

function renderInlines(inlines: readonly Inline[], keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  for (let i = 0; i < inlines.length; i += 1) {
    const node = inlines[i];
    if (node) out.push(renderInline(node, `${keyPrefix}-${i}`));
  }
  return out;
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copyLabel = t(copied ? "chat:code.copied" : "chat:code.copy");
  const handleCopy = () => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="my-2.5 overflow-hidden rounded-xl bg-card/90 shadow-[inset_0_0_0_1px_var(--border)]">
      <div className="flex items-center justify-between border-b border-border/70 bg-secondary/45 px-3 py-1.5">
        <span className="font-mono text-[11px] text-muted-foreground">{lang || "text"}</span>
        <Button
          variant="ghost"
          size="icon-xs"
          title={copyLabel}
          aria-label={copyLabel}
          onClick={handleCopy}
          className="text-muted-foreground hover:text-foreground"
        >
          {copied ? <Check className="text-ok" /> : <Copy />}
        </Button>
      </div>
      <pre className="m-0 overflow-x-auto px-3.5 py-3 font-mono text-[12px] leading-[1.6] text-foreground/95">
        <code>{code}</code>
      </pre>
    </div>
  );
}

const ALIGN_CLASS: Record<TableAlign, string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

function renderBlock(block: Block, key: string): ReactNode {
  switch (block.kind) {
    case "heading": {
      const cls =
        block.level === 1
          ? "mt-5 mb-2 text-[17px] font-semibold tracking-tight first:mt-0"
          : block.level === 2
            ? "mt-4.5 mb-2 text-[15px] font-semibold tracking-tight first:mt-0"
            : block.level === 3
              ? "mt-3.5 mb-1.5 text-[14px] font-semibold first:mt-0"
              : "mt-3 mb-1 text-[13.5px] font-semibold text-foreground/90 first:mt-0";
      const content = renderInlines(block.inlines, key);
      if (block.level === 1)
        return (
          <h1 key={key} className={cls}>
            {content}
          </h1>
        );
      if (block.level === 2)
        return (
          <h2 key={key} className={cls}>
            {content}
          </h2>
        );
      if (block.level === 3)
        return (
          <h3 key={key} className={cls}>
            {content}
          </h3>
        );
      return (
        <h4 key={key} className={cls}>
          {content}
        </h4>
      );
    }
    case "paragraph":
      return (
        <p key={key} className="my-2 leading-[1.72] break-words first:mt-0 last:mb-0">
          {renderInlines(block.inlines, key)}
        </p>
      );
    case "code":
      return <CodeBlock key={key} lang={block.lang} code={block.code} />;
    case "hr":
      return <hr key={key} className="my-4 border-0 border-t border-border/80" />;
    case "blockquote":
      return (
        <blockquote key={key} className="my-2.5 border-l-2 border-primary/45 pl-3.5 text-muted-foreground [&>p]:my-1">
          {renderBlocks(block.blocks, key)}
        </blockquote>
      );
    case "list": {
      const items: ReactNode[] = [];
      for (let idx = 0; idx < block.items.length; idx += 1) {
        const item = block.items[idx];
        if (!item) continue;
        const itemKey = `${key}-li${idx}`;
        items.push(
          <li
            key={itemKey}
            className={block.ordered ? "pl-0.5 marker:text-muted-foreground" : "pl-0.5 marker:text-muted-foreground/80"}
          >
            {renderInlines(item, itemKey)}
          </li>,
        );
      }
      return block.ordered ? (
        <ol key={key} start={block.start} className="my-2 list-decimal space-y-1.5 pl-5 leading-[1.68]">
          {items}
        </ol>
      ) : (
        <ul key={key} className="my-2 list-disc space-y-1.5 pl-5 leading-[1.68]">
          {items}
        </ul>
      );
    }
    case "table": {
      const headCells: ReactNode[] = [];
      for (let ci = 0; ci < block.headers.length; ci += 1) {
        const cell = block.headers[ci];
        const cellKey = `${key}-th${ci}`;
        headCells.push(
          <th
            key={cellKey}
            className={cn("px-3.5 py-2 font-medium text-muted-foreground", ALIGN_CLASS[block.aligns[ci] ?? "left"])}
          >
            {cell ? renderInlines(cell, cellKey) : null}
          </th>,
        );
      }
      const bodyRows: ReactNode[] = [];
      for (let ri = 0; ri < block.rows.length; ri += 1) {
        const row = block.rows[ri];
        const rowCells: ReactNode[] = [];
        for (let ci = 0; ci < block.headers.length; ci += 1) {
          const cellKey = `${key}-td${ri}-${ci}`;
          rowCells.push(
            <td
              key={cellKey}
              className={cn("px-3.5 py-2.5 align-top text-foreground/95", ALIGN_CLASS[block.aligns[ci] ?? "left"])}
            >
              {renderInlines(row?.[ci] ?? [], cellKey)}
            </td>,
          );
        }
        bodyRows.push(<tr key={`${key}-tr${ri}`}>{rowCells}</tr>);
      }
      return (
        <div key={key} className="my-3 overflow-x-auto rounded-xl bg-card/55 shadow-[inset_0_0_0_1px_var(--border)]">
          <table className="w-full border-collapse text-[13px] leading-relaxed">
            <thead>
              <tr className="border-b border-border/80 bg-secondary/35">{headCells}</tr>
            </thead>
            <tbody className="divide-y divide-border/60">{bodyRows}</tbody>
          </table>
        </div>
      );
    }
  }
}

function renderBlocks(blocks: readonly Block[], keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (block) out.push(renderBlock(block, `${keyPrefix}-b${i}`));
  }
  return out;
}

/** 把 agent 正文按 Markdown 渲染为 React 元素（不碰 dangerouslySetInnerHTML） */
export function MarkdownView({ text }: { text: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return <div className="min-w-0 text-[13.5px] text-foreground select-text">{renderBlocks(blocks, "md")}</div>;
}
