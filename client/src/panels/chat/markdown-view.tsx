import { Check, Copy } from "lucide-react";
import { createElement, memo, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Blocks } from "../../../../server/src/contract/chat/blocks.ts";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { type Block, type Inline, parseBlock, parseTail } from "./markdown.ts";
import { FileRef } from "./open-file-context.tsx";

/** 图标按钮：复制一段文字，成功了勾一下 */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const title = copied ? t("chat:copied") : label;
  return (
    <Tip label={title}>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={title}
        className="dm-touch-target shrink-0 rounded-sm text-muted-foreground hover:text-foreground"
        onClick={() =>
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => setCopied(false), 1500);
          })
        }
      >
        {copied ? <Check className="text-ok" /> : <Copy />}
      </Button>
    </Tip>
  );
}

const inlines = (list: readonly Inline[]): ReactNode[] => list.map(inline);

function inline(n: Inline, i: number): ReactNode {
  switch (n.kind) {
    case "text":
      return n.text;
    case "break":
      return <br key={i} />;
    case "code": {
      const code = (
        <code key={i} className="rounded-sm bg-secondary/85 px-1 py-px font-mono text-[0.9em]">
          {n.text}
        </code>
      );
      // 反引号里写的是项目里的文件（`src/a.ts:12`）：点一下在右侧打开（adr-022 §5）
      return (
        <FileRef key={i} raw={n.text} mode="code" variant="code" fallback={code}>
          {n.text}
        </FileRef>
      );
    }
    case "strong":
      return (
        <strong key={i} className="font-semibold">
          {inlines(n.children)}
        </strong>
      );
    case "em":
      return <em key={i}>{inlines(n.children)}</em>;
    case "strike":
      return (
        <del key={i} className="text-muted-foreground">
          {inlines(n.children)}
        </del>
      );
    case "link":
      return n.external ? (
        <a
          key={i}
          href={n.href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary-text underline decoration-primary-border underline-offset-2 hover:decoration-primary-text"
        >
          {n.text}
        </a>
      ) : (
        <FileRef
          key={i}
          raw={n.href}
          mode="link"
          variant="link"
          fallback={
            <Tip label={n.href}>
              <span className="font-medium text-primary-text">{n.text}</span>
            </Tip>
          }
        >
          {n.text}
        </FileRef>
      );
  }
}

const HEADING = ["", "text-display", "text-title", "text-title", "text-read"];
const ALIGN = { left: "text-left", center: "text-center", right: "text-right" } as const;

function block(b: Block, i: number): ReactNode {
  switch (b.kind) {
    case "heading":
      return createElement(
        `h${b.level}`,
        { key: i, className: `mt-4 mb-1.5 font-semibold first:mt-0 ${HEADING[b.level]}` },
        inlines(b.inlines),
      );
    case "paragraph":
      return (
        <p key={i} className="my-2 break-words first:mt-0 last:mb-0">
          {inlines(b.inlines)}
        </p>
      );
    case "code":
      return <CodeBlock key={i} lang={b.lang} code={b.code} />;
    case "hr":
      return <hr key={i} className="my-4 border-0 border-t border-border" />;
    case "quote":
      return (
        <blockquote key={i} className="my-2 border-l-2 border-primary/45 pl-3 text-muted-foreground">
          {b.blocks.map(block)}
        </blockquote>
      );
    case "list":
      return createElement(
        b.ordered ? "ol" : "ul",
        {
          key: i,
          start: b.ordered ? b.start : undefined,
          className: `my-2 space-y-1 pl-5 marker:text-muted-foreground ${b.ordered ? "list-decimal" : "list-disc"}`,
        },
        // biome-ignore lint/suspicious/noArrayIndexKey: 块和单元格只往后加、原地变，位置就是身份
        b.items.map((item, j) => <li key={j}>{inlines(item)}</li>),
      );
    case "table":
      return (
        <div key={i} className="my-3 overflow-x-auto rounded-xl ring-1 ring-border">
          <table className="w-full border-collapse text-body">
            <thead className="bg-secondary/50 text-muted-foreground">
              <tr>
                {b.headers.map((h, j) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: 块和单元格只往后加、原地变，位置就是身份
                  <th key={j} className={`px-3 py-1.5 font-medium ${ALIGN[b.aligns[j] ?? "left"]}`}>
                    {inlines(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {b.rows.map((row, r) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 块和单元格只往后加、原地变，位置就是身份
                <tr key={r}>
                  {b.headers.map((_, j) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: 块和单元格只往后加、原地变，位置就是身份
                    <td key={j} className={`px-3 py-1.5 align-top ${ALIGN[b.aligns[j] ?? "left"]}`}>
                      {inlines(row[j] ?? [])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const { t } = useT();
  return (
    <div className="group/code relative my-3 overflow-hidden rounded-xl bg-secondary/45 ring-1 ring-border">
      <div className="flex h-8 items-center justify-between border-b border-border/70 pr-1.5 pl-3.5 font-mono text-caption text-muted-foreground">
        {lang || "text"}
        <span className="opacity-60 transition-opacity duration-(--dur-1) group-hover/code:opacity-100 focus-within:opacity-100">
          <CopyButton text={code} label={t("chat:copyCode")} />
        </span>
      </div>
      <pre className="m-0 overflow-x-auto px-3.5 py-3 font-mono text-xs leading-[1.65]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

/** 一块：源文字没变就不重解析、不重画（流式输出时只有最后一块在变，live 的那块） */
const Chunk = memo(function Chunk({ src, live = false }: { src: string; live?: boolean }) {
  return (live ? parseTail(src) : parseBlock(src)).map(block);
});

const PAGE = 32;

/** 定下来的一页块：页满了就再也不变，memo 直接跳过 */
const Page = memo(function Page({ done, from, to }: { done: string[]; from: number; to: number }) {
  // biome-ignore lint/suspicious/noArrayIndexKey: 定下来的块只往后加、永不变，位置就是身份
  return done.slice(from, to).map((src, i) => <Chunk key={from + i} src={src} />);
});

/**
 * agent 的正文（不碰 dangerouslySetInnerHTML）。块在叠的时候就切好了：定下来的按页画，
 * 流式时只有最后一块（tail）在变，每来一小段只重解析、重画这一块。
 */
export const MarkdownView = memo(function MarkdownView({ blocks }: { blocks: Blocks }) {
  const pages: ReactNode[] = [];
  for (let from = 0; from < blocks.count; from += PAGE)
    pages.push(<Page key={from} done={blocks.done} from={from} to={Math.min(blocks.count, from + PAGE)} />);
  return (
    <div className="min-w-0 text-read leading-[1.7] select-text [&>*:first-child]:mt-0">
      {pages}
      <Chunk src={blocks.tail} live />
    </div>
  );
});
