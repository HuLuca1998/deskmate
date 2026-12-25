import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { FileText, Folder } from "lucide-react";
import { type KeyboardEvent, type RefObject, useCallback, useDeferredValue, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { type FileHit, type FileRef, findRefs } from "../../../../../server/src/contract/chat/attachments.ts";
import { listFiles } from "../../../api/chat.ts";
import { useT } from "../../../i18n/use-t.ts";
import { qk } from "../../../lib/query-keys.ts";
import { insertRef } from "../composer-bus.ts";
import { insertMention, mentionAt, mentionResultsStale } from "./model.ts";

/**
 * @ 引用项目里的文件（adr-033 §6）：光标前在打 @ 就在输入框上方弹出搜索，↑↓ 选、回车或 Tab 插进去、Esc 关；
 * 选的是文件夹就接着列它里面的。插进去的就是文字 `@路径`，发出时服务认得出的才当引用。
 */
export function useMention(
  sessionId: string,
  text: string,
  setText: (v: string) => void,
  area: RefObject<HTMLTextAreaElement | null>,
) {
  const [caret, setCaret] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const at = mentionAt(text, caret);
  const open = at !== undefined && dismissed !== at.start;
  const q = useDeferredValue(at?.q ?? "");
  const hits = useQuery({
    queryKey: qk.fileHits(sessionId, q),
    queryFn: ({ signal }) => listFiles(sessionId, q, signal),
    enabled: open,
    staleTime: 10_000,
    placeholderData: keepPreviousData,
  });
  const list = open ? (hits.data ?? []) : [];
  /**
   * 画着的还是上一个关键字的结果（或者这个关键字的结果一条都还没到）。
   * 这个关键字本来就有缓存、只是在后台重取的不算：画着的就是它的结果，主人用方向键选了第 3 条再回车，
   * 不能因为「正在取」就改成等结果到了选第 1 条
   */
  const waiting = hits.isPlaceholderData || (hits.isFetching && hits.data === undefined);
  const stale = open && mentionResultsStale(at?.q ?? "", q, waiting);
  /** 结果还没到就按了回车：记下是哪个关键字，结果一到就选第一条 */
  const [wantPick, setWantPick] = useState<string | null>(null);
  // 换了搜的字：选中回到第一条
  const [lastQ, setLastQ] = useState(q);
  if (lastQ !== q) {
    setLastQ(q);
    setIndex(0);
  }
  // 不在打 @ 了：下一次打 @ 再弹
  useEffect(() => {
    if (!at) setDismissed(null);
  }, [at]);

  const place = useCallback(
    (pos: number) =>
      requestAnimationFrame(() => {
        const el = area.current;
        if (!el) return;
        el.focus({ preventScroll: true });
        el.setSelectionRange(pos, pos);
        setCaret(pos);
      }),
    [area],
  );

  /** 插件页面加来的引用（文件树「加到对话」，adr-033 §8）：插在光标处，和弹出里选的一样垫底色 */
  const latest = useRef(text);
  latest.current = text;
  const addRef = useCallback(
    (ref: FileRef) => {
      const now = latest.current;
      const next = insertRef(now, area.current?.selectionEnd ?? now.length, ref.path);
      setText(next.text);
      setPicked((s) => new Set(s).add(ref.path));
      place(next.caret);
    },
    [area, setText, place],
  );

  const pick = (hit: FileHit) => {
    if (!at) return;
    const next = insertMention(text, at, hit.path, hit.dir === true);
    setText(next.text);
    if (!hit.dir) setPicked((s) => new Set(s).add(hit.path));
    place(next.caret);
  };

  /** 「+」菜单里的「引用项目里的文件」：在光标处插一个 @（前面不是空白就先补空格） */
  const start = () => {
    const el = area.current;
    const pos = el ? el.selectionEnd : text.length;
    const before = text.slice(0, pos);
    const lead = before && !/\s$/.test(before) ? " " : "";
    setText(`${before}${lead}@${text.slice(pos)}`);
    setDismissed(null);
    place(pos + lead.length + 1);
  };

  const pickRef = useRef(pick);
  pickRef.current = pick;
  const first = list[0];
  useEffect(() => {
    if (wantPick === null) return;
    if (!open || at?.q !== wantPick || hits.isError) {
      setWantPick(null);
      return;
    }
    if (stale) return;
    if (first) pickRef.current(first);
    setWantPick(null);
  }, [wantPick, open, at?.q, stale, first, hits.isError]);

  /** 弹出时接管上下键、回车、Tab、Esc；接管了回 true，输入框就别再处理（比如回车发送） */
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || !at || e.nativeEvent.isComposing) return false;
    if (e.key === "Escape") {
      setDismissed(at.start);
      return true;
    }
    const choose = (e.key === "Enter" && !e.shiftKey) || e.key === "Tab";
    if (choose && stale) {
      setWantPick(at?.q ?? "");
      return true;
    }
    if (list.length === 0) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const d = e.key === "ArrowDown" ? 1 : -1;
      setIndex((i) => (i + d + list.length) % list.length);
      return true;
    }
    if (choose) {
      const hit = list[Math.min(index, list.length - 1)];
      if (hit) pick(hit);
      return true;
    }
    return false;
  };

  const track = (el: HTMLTextAreaElement) => setCaret(el.selectionEnd);

  return {
    open,
    list,
    loading: hits.isFetching && !hits.data,
    index,
    setIndex,
    pick,
    start,
    addRef,
    onKeyDown,
    track,
    picked,
  };
}

/** 输入框上方的搜索结果 */
export function MentionPopup({
  list,
  index,
  loading,
  onHover,
  onPick,
}: {
  list: readonly FileHit[];
  index: number;
  loading: boolean;
  onHover(i: number): void;
  onPick(hit: FileHit): void;
}) {
  const { t } = useT();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [index]);
  return (
    <div
      data-mention-popup=""
      className="absolute bottom-full left-4 z-20 mb-2 w-[min(440px,calc(100%-2rem))] origin-bottom-left animate-[dm-pop-in_var(--dur-2)_var(--ease-out-soft)] rounded-xl bg-popover p-1.5 text-popover-foreground shadow-dialog ring-1 ring-border"
    >
      <div className="px-2 pt-1 pb-1.5 text-caption text-muted-foreground">{t("chat:attach.mentionHead")}</div>
      <div ref={box} role="listbox" aria-label={t("chat:attach.mentionHead")} className="max-h-64 overflow-y-auto">
        {list.length === 0 ? (
          <div className="px-2 py-3 text-caption text-muted-foreground">
            {loading ? "…" : t("chat:attach.mentionEmpty")}
          </div>
        ) : (
          list.map((hit, i) => {
            const cut = hit.path.replace(/\/$/, "").lastIndexOf("/");
            const name = hit.path.slice(cut + 1);
            const dir = hit.path.slice(0, cut + 1);
            const Icon = hit.dir ? Folder : FileText;
            return (
              <div
                key={hit.path}
                role="option"
                tabIndex={-1}
                aria-selected={i === index}
                data-index={i}
                onMouseEnter={() => onHover(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  onPick(hit);
                }}
                className={cn(
                  "flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2 text-body",
                  i === index && "bg-accent text-accent-foreground",
                )}
              >
                <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="shrink-0 truncate">{name}</span>
                <span className="min-w-0 truncate text-caption text-muted-foreground" dir="rtl">
                  {dir ? <bdi>{dir}</bdi> : null}
                </span>
              </div>
            );
          })
        )}
      </div>
      <div className="mt-1 border-t border-border px-2 pt-1.5 pb-0.5 text-caption text-muted-foreground">
        {t("chat:attach.mentionHint")}
      </div>
    </div>
  );
}

/**
 * 输入框底下垫的一层：和输入框同样的字号、边距、换行，字透明，只给认得的 @路径 垫一块淡蓝底。
 * 输入框滚动时跟着滚（scrollTop 由输入框同步过来）。
 */
export function MentionMirror({
  text,
  picked,
  scroll,
  className,
}: {
  text: string;
  picked: ReadonlySet<string>;
  scroll: number;
  className: string;
}) {
  const refs = findRefs(text).filter((r) => picked.has(r.path));
  if (refs.length === 0) return null;
  const parts: React.ReactNode[] = [];
  let from = 0;
  for (const r of refs) {
    const end = r.end;
    parts.push(text.slice(from, r.at));
    parts.push(
      <mark
        key={r.at}
        className="rounded-[4px] bg-info-soft text-transparent shadow-[0_0_0_1px_var(--color-info-soft)]"
      >
        {text.slice(r.at, end)}
      </mark>,
    );
    from = end;
  }
  parts.push(`${text.slice(from)}\n`);
  return (
    <div
      aria-hidden
      data-mention-mirror=""
      className={cn(
        "pointer-events-none absolute inset-0 overflow-hidden break-words whitespace-pre-wrap text-transparent",
        className,
      )}
    >
      <div style={{ transform: `translateY(${-scroll}px)` }}>{parts}</div>
    </div>
  );
}
