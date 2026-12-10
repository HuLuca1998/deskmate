import { ChevronRight } from "lucide-react";
import { memo, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import { CopyButton } from "./markdown-view.tsx";

/**
 * 可折叠的 JSON 树（adr-028 §3）：替代一大坨等宽纯文本。
 * 前两层（条目数不多时）默认展开，更深的默认收起并给出简短预览；超长数组/对象分批展开避免卡顿。
 */

const PAGE_SIZE = 50;
const PREVIEW_MAX = 48;

function inlinePreview(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string") {
    const clean = value.replace(/\s+/g, " ");
    return clean.length > 24 ? `"${clean.slice(0, 23)}…"` : `"${clean}"`;
  }
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return `[${value.length}]`;
  if (typeof value === "object") return "{…}";
  return String(value);
}

function summarizeObject(entries: readonly [string, unknown][]): string {
  const parts: string[] = [];
  let len = 0;
  for (const [k, v] of entries) {
    const seg = `${k}: ${inlinePreview(v)}`;
    if (parts.length > 0 && len + seg.length + 2 > PREVIEW_MAX) {
      parts.push("…");
      break;
    }
    parts.push(seg);
    len += seg.length + 2;
    if (parts.length >= 3 && entries.length > 3) {
      parts.push("…");
      break;
    }
  }
  return parts.join(", ");
}

function Primitive({ value }: { value: unknown }) {
  if (value === null) return <span className="italic text-muted-foreground">null</span>;
  if (typeof value === "string") {
    return <span className="break-words text-ok">{JSON.stringify(value)}</span>;
  }
  if (typeof value === "number") {
    return <span className="tabular-nums text-info">{String(value)}</span>;
  }
  if (typeof value === "boolean") {
    return <span className="text-warn">{String(value)}</span>;
  }
  return <span className="text-muted-foreground">{String(value)}</span>;
}

function JsonNode({ name, value, depth }: { name?: string; value: unknown; depth: number }) {
  const { t } = useT();
  const isArray = Array.isArray(value);
  const isObject = !isArray && typeof value === "object" && value !== null;

  const entries = useMemo<[string, unknown][]>(() => {
    if (isArray) return value.map((v, i) => [String(i), v]);
    if (isObject) return Object.entries(value as Record<string, unknown>);
    return [];
  }, [isArray, isObject, value]);

  const [open, setOpen] = useState(() => depth < 2 && entries.length <= 20);
  const [limit, setLimit] = useState(PAGE_SIZE);

  if (!isArray && !isObject) {
    return (
      <div className="flex min-w-0 items-baseline gap-1 py-px pl-4 leading-[1.55]">
        {name !== undefined ? (
          <span className="shrink-0 text-foreground/85">
            {name}
            <span className="text-muted-foreground">:</span>
          </span>
        ) : null}
        <Primitive value={value} />
      </div>
    );
  }

  const openBrace = isArray ? "[" : "{";
  const closeBrace = isArray ? "]" : "}";

  if (entries.length === 0) {
    return (
      <div className="flex min-w-0 items-baseline gap-1 py-px pl-4 leading-[1.55]">
        {name !== undefined ? (
          <span className="shrink-0 text-foreground/85">
            {name}
            <span className="text-muted-foreground">:</span>
          </span>
        ) : null}
        <span className="text-muted-foreground">
          {openBrace}
          {closeBrace}
        </span>
      </div>
    );
  }

  const countLabel = isArray
    ? t("chat:tool.json.items", { count: entries.length })
    : t("chat:tool.json.keys", { count: entries.length });
  const visible = entries.slice(0, limit);
  const remaining = entries.length - visible.length;

  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        data-json-toggle=""
        onClick={() => setOpen((v) => !v)}
        className="dm-press-row flex w-full min-w-0 cursor-pointer items-baseline gap-1 rounded-sm px-0.5 py-px text-left leading-[1.55] outline-none hover:bg-secondary/70 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3 shrink-0 self-center text-muted-foreground/75 transition-transform duration-(--dur-1)",
            open && "rotate-90",
          )}
        />
        {name !== undefined ? (
          <span className="shrink-0 text-foreground/90">
            {name}
            <span className="text-muted-foreground">:</span>
          </span>
        ) : null}
        <span className="shrink-0 text-muted-foreground">{openBrace}</span>
        {!open ? (
          <span className="min-w-0 truncate text-muted-foreground">
            {isArray ? countLabel : summarizeObject(entries)}
          </span>
        ) : (
          <span className="shrink-0 text-2xs text-muted-foreground/80">{countLabel}</span>
        )}
        {!open ? <span className="shrink-0 text-muted-foreground">{closeBrace}</span> : null}
      </button>

      {open ? (
        <div className="ml-2 border-l border-border/75 pl-2">
          {visible.map(([k, v]) => (
            <JsonNode key={k} name={k} value={v} depth={depth + 1} />
          ))}
          {remaining > 0 ? (
            <button
              type="button"
              onClick={() => setLimit((n) => n + PAGE_SIZE)}
              className="dm-press-row my-0.5 ml-4 cursor-pointer rounded-sm px-1.5 py-0.5 text-2xs text-primary-text outline-none hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t("chat:tool.json.more", { count: remaining })}
            </button>
          ) : null}
          <div className="pl-1 text-muted-foreground">{closeBrace}</div>
        </div>
      ) : null}
    </div>
  );
}

export const JsonTree = memo(function JsonTree({
  value,
  extraActions,
}: {
  value: unknown;
  extraActions?: React.ReactNode;
}) {
  const { t } = useT();
  const formatted = useMemo(() => {
    try {
      return JSON.stringify(value, null, 2) ?? String(value);
    } catch {
      return String(value);
    }
  }, [value]);

  return (
    <div data-json-tree="" className="relative overflow-hidden rounded-lg bg-secondary/35 ring-1 ring-border/75">
      <div className="absolute top-1.5 right-1.5 z-10 flex items-center gap-0.5 rounded-md bg-secondary/90 p-0.5 ring-1 ring-border/60">
        {extraActions}
        <CopyButton text={formatted} label={t("chat:tool.json.copy")} />
      </div>
      <div className="max-h-72 overflow-auto py-2 pr-14 pl-2.5 font-mono text-caption select-text">
        <JsonNode value={value} depth={0} />
      </div>
    </div>
  );
});
