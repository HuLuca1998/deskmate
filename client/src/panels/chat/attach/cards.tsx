import { FileText, Folder, Image as ImageIcon, TextQuote, X } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { type Attachment, isTextual } from "../../../../../server/src/contract/chat/attachments.ts";
import { getFile } from "../../../api/chat.ts";
import { Tip } from "../../../components/tooltip.tsx";
import { useT } from "../../../i18n/use-t.ts";
import { useChatFiles } from "../open-file-context.tsx";
import { Lightbox, type LightboxImage, TextDialog, useFileUrl } from "./file-view.tsx";
import { extLabel, type Pending } from "./model.ts";

/**
 * 附件卡（adr-033，预览稿 tmp/design/chat-attachments）：图片是 3:2 的缩略图，文件是一张小卡（类型、名字、一行小字）。
 * 输入框里的能删、传的时候变淡带一根进度线、传不了的标红写原因；发出去的摆在气泡上方，只有一张图时画大一点。
 */

interface CardData {
  key: string;
  name: string;
  kind: Attachment["kind"];
  state: "uploading" | "ready" | "error";
  file?: Attachment;
  local?: string;
  error?: string;
  lines?: number;
}

const fromPending = (p: Pending): CardData => ({
  key: p.key,
  name: p.name,
  state: p.state,
  kind: p.state === "ready" ? p.file.kind : p.kind,
  ...(p.state === "ready" ? { file: p.file } : {}),
  ...(p.preview ? { local: p.preview } : {}),
  ...(p.state === "error" ? { error: p.error } : {}),
  ...(p.state === "uploading" && p.lines !== undefined ? { lines: p.lines } : {}),
});

const sizeText = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

/** 输入框上方那一排 */
export function AttachmentTray({
  sessionId,
  list,
  onRemove,
  onPutBack,
}: {
  sessionId: string;
  list: readonly Pending[];
  onRemove(key: string): void;
  onPutBack(key: string, text: string): void;
}) {
  const cards = list.map(fromPending);
  return (
    <Cards
      sessionId={sessionId}
      cards={cards}
      onRemove={onRemove}
      onPutBack={onPutBack}
      className="w-full self-stretch px-3 pt-2.5"
    />
  );
}

/** 发出去的消息上方那一排：靠右 */
export function MessageFiles({ sessionId, files }: { sessionId: string; files: readonly Attachment[] }) {
  const cards = files.map(
    (file, i): CardData => ({ key: `${i}`, name: file.name, kind: file.kind, state: "ready", file }),
  );
  const solo = files.length === 1 && files[0]?.kind === "image";
  return <Cards sessionId={sessionId} cards={cards} solo={solo} className="max-w-[85%] justify-end" />;
}

function Cards({
  sessionId,
  cards,
  solo = false,
  onRemove,
  onPutBack,
  className,
}: {
  sessionId: string;
  cards: readonly CardData[];
  solo?: boolean;
  onRemove?: (key: string) => void;
  onPutBack?: (key: string, text: string) => void;
  className?: string;
}) {
  const files = useChatFiles();
  const [view, setView] = useState<number | null>(null);
  const [reading, setReading] = useState<{ key: string; name: string; stored: string; lines?: number } | null>(null);
  const images = cards.filter((c) => c.kind === "image" && c.state !== "error");
  const shown: LightboxImage[] = images.map((c) => ({
    name: c.name,
    ...(c.file?.stored ? { stored: c.file.stored } : {}),
    ...(c.local ? { local: c.local } : {}),
  }));
  const open = (c: CardData) => {
    if (c.state === "error") return;
    if (c.kind === "image") return setView(images.indexOf(c));
    const f = c.file;
    if (!f) return;
    if (f.kind === "folder" && f.path && files?.root && f.path.startsWith(`${files.root}/`))
      return files.open({ kind: "folder", project: files.project, path: f.path.slice(files.root.length + 1) });
    if (!f.stored) return;
    if (f.kind === "text" || isTextual(f))
      return setReading({ key: c.key, name: f.name, stored: f.stored, ...(f.lines ? { lines: f.lines } : {}) });
    void download(sessionId, f.stored, f.name);
  };
  if (cards.length === 0) return null;
  return (
    <div
      data-attachments=""
      className={cn(
        "flex max-h-[136px] flex-wrap gap-2 overflow-y-auto overscroll-contain [scrollbar-width:none]",
        className,
      )}
    >
      {cards.map((c) => (
        <Card
          key={c.key}
          sessionId={sessionId}
          card={c}
          solo={solo}
          onOpen={() => open(c)}
          {...(onRemove ? { onRemove: () => onRemove(c.key) } : {})}
        />
      ))}
      <Lightbox sessionId={sessionId} images={shown} start={view} onClose={() => setView(null)} />
      <TextDialog
        sessionId={sessionId}
        open={reading}
        onClose={() => setReading(null)}
        {...(onPutBack && reading
          ? {
              onPutBack: (text: string) => {
                onPutBack(reading.key, text);
                setReading(null);
              },
            }
          : {})}
      />
    </div>
  );
}

function Card({
  sessionId,
  card,
  solo,
  onOpen,
  onRemove,
}: {
  sessionId: string;
  card: CardData;
  solo: boolean;
  onOpen(): void;
  onRemove?: () => void;
}) {
  const { t } = useT();
  const f = card.file;
  const uploading = card.state === "uploading";
  const failed = card.state === "error";
  const isImage = card.kind === "image" && !failed;
  const url = useFileUrl(sessionId, isImage ? f?.stored : undefined, card.local);
  const sub = failed
    ? t(card.error ?? "chat:attach.failed")
    : card.kind === "text"
      ? t("chat:attach.lines", { lines: f?.lines ?? card.lines ?? 0 })
      : card.kind === "folder"
        ? (f?.path?.replace(/\/[^/]+\/?$/, "") ?? t("chat:attach.folder"))
        : [extLabel(card.name), f?.size !== undefined ? sizeText(f.size) : ""].filter(Boolean).join(" · ") ||
          t("chat:attach.uploading");
  const label = isImage ? t("chat:attach.view") : t("chat:attach.open");
  return (
    <div
      data-attachment={card.kind}
      data-state={card.state}
      className={cn(
        "group/att relative shrink-0 animate-[dm-pop-in_var(--dur-2)_var(--ease-out-soft)_backwards] rounded-xl",
        isImage ? (solo ? "max-h-[220px] max-w-[320px]" : "h-14 w-[84px]") : "h-14",
        solo || !isImage ? "" : "overflow-hidden",
      )}
    >
      <Tip label={failed ? card.name : `${label} · ${card.name}`}>
        <button
          type="button"
          aria-label={`${label} · ${card.name}`}
          onClick={onOpen}
          disabled={failed}
          className={cn(
            "dm-press block size-full overflow-hidden rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
            isImage
              ? "cursor-zoom-in bg-secondary ring-1 ring-border ring-inset"
              : "flex max-w-[232px] min-w-[168px] cursor-pointer items-center gap-2.5 bg-secondary pr-3.5 pl-2 transition-colors duration-(--dur-1) hover:bg-accent",
            failed &&
              "cursor-default bg-destructive-soft ring-1 ring-destructive-border ring-inset hover:bg-destructive-soft",
          )}
        >
          {isImage ? (
            url ? (
              <img
                src={url}
                alt={card.name}
                draggable={false}
                className={cn(
                  "block transition-opacity duration-(--dur-2)",
                  solo ? "max-h-[220px] max-w-[320px] object-contain" : "size-full object-cover",
                  uploading && "opacity-45",
                )}
              />
            ) : (
              <span className={cn("grid place-items-center text-muted-foreground", solo ? "h-32 w-48" : "size-full")}>
                <ImageIcon className="size-4" aria-hidden />
              </span>
            )
          ) : (
            <>
              <TypeIcon kind={card.kind} name={card.name} failed={failed} />
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-body font-medium">{card.name}</span>
                <span className={cn("truncate text-caption text-muted-foreground", failed && "text-destructive")}>
                  {sub}
                  {uploading && card.kind !== "image" ? ` · ${t("chat:attach.uploading")}` : ""}
                </span>
              </span>
            </>
          )}
        </button>
      </Tip>
      {uploading ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 overflow-hidden rounded-b-xl bg-foreground/15"
        >
          <span className="absolute inset-y-0 left-0 w-1/3 animate-[dm-upload_1.1s_ease-in-out_infinite] bg-foreground" />
        </span>
      ) : null}
      {onRemove ? (
        <Tip label={t("chat:attach.remove")}>
          <button
            type="button"
            aria-label={`${t("chat:attach.remove")} · ${card.name}`}
            onClick={onRemove}
            className="absolute top-1 right-1 grid size-[18px] cursor-pointer place-items-center rounded-full bg-popover/90 text-foreground opacity-0 ring-1 ring-border transition-opacity duration-(--dur-1) outline-none group-hover/att:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:opacity-100"
          >
            <X className="size-[11px]" strokeWidth={2.5} />
          </button>
        </Tip>
      ) : null}
    </div>
  );
}

/** 文件卡左边那块：纸片上写扩展名；文件夹、粘贴的文字换图标 */
function TypeIcon({ kind, name, failed }: { kind: Attachment["kind"]; name: string; failed: boolean }) {
  if (kind === "folder")
    return (
      <Folder className={cn("size-[22px] shrink-0 text-muted-foreground", failed && "text-destructive")} aria-hidden />
    );
  const ext = kind === "text" ? "" : extLabel(name);
  const Icon = kind === "text" ? TextQuote : FileText;
  return (
    <span
      className={cn(
        "relative grid h-10 w-8 shrink-0 place-items-center rounded-md bg-background text-muted-foreground ring-1 ring-border ring-inset",
        failed && "text-destructive",
      )}
    >
      <Icon className={cn("size-[15px]", ext && "-mt-2")} aria-hidden />
      {ext ? (
        <span className="absolute bottom-1 text-[8.5px] leading-none font-semibold tracking-wide">{ext}</span>
      ) : null}
    </span>
  );
}

/** 不是图片也不是文字的：取回来交给浏览器下载 */
async function download(sessionId: string, stored: string, name: string) {
  const url = URL.createObjectURL(await getFile(sessionId, stored));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
