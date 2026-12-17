import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, CornerDownLeft, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { getFile } from "../../../api/chat.ts";
import { Tip } from "../../../components/tooltip.tsx";
import { useT } from "../../../i18n/use-t.ts";
import { qk } from "../../../lib/query-keys.ts";

/**
 * 附件的字节怎么到界面上（adr-031 §4）：<img> 带不了令牌，带着令牌取回来换成 blob 地址；
 * 内容按哈希命名、不会变，取一次一直用，缓存扔掉时把地址放掉。
 */

const watched = new WeakSet<QueryClient>();
function revokeOnRemove(client: QueryClient) {
  if (watched.has(client)) return;
  watched.add(client);
  client.getQueryCache().subscribe((e) => {
    const key = e.query.queryKey;
    if (e.type === "removed" && key[0] === "attachments" && key[3] === "url" && typeof e.query.state.data === "string")
      URL.revokeObjectURL(e.query.state.data);
  });
}

/** 一个传好的附件的 blob 地址；local 是还在传时本机的预览，有它就不去取 */
export function useFileUrl(sessionId: string, stored: string | undefined, local?: string): string | undefined {
  const client = useQueryClient();
  revokeOnRemove(client);
  const q = useQuery({
    queryKey: qk.chatFile(sessionId, stored ?? "", "url"),
    queryFn: async () => URL.createObjectURL(await getFile(sessionId, stored ?? "")),
    enabled: !local && stored !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 5 * 60_000,
    retry: false,
  });
  return local ?? q.data;
}

/** 一个附件的文字（粘贴的长文字、文本文件） */
export function useFileText(sessionId: string, stored: string | undefined) {
  return useQuery({
    queryKey: qk.chatFile(sessionId, stored ?? "", "text"),
    queryFn: async () => (await getFile(sessionId, stored ?? "")).text(),
    enabled: stored !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
}

export interface LightboxImage {
  name: string;
  stored?: string;
  local?: string;
}

/** 看大图：几张图左右切换（← →），Esc 关 */
export function Lightbox({
  sessionId,
  images,
  start,
  onClose,
}: {
  sessionId: string;
  images: readonly LightboxImage[];
  start: number | null;
  onClose(): void;
}) {
  const { t } = useT();
  const [at, setAt] = useState(start ?? 0);
  useEffect(() => {
    if (start !== null) setAt(start);
  }, [start]);
  const img = images[Math.min(at, images.length - 1)];
  const url = useFileUrl(sessionId, img?.stored, img?.local);
  const many = images.length > 1;
  const go = (d: number) => setAt((i) => (i + d + images.length) % images.length);
  return (
    <Dialog open={start !== null && img !== undefined} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        showCloseButton={false}
        data-lightbox=""
        onKeyDown={(e) => {
          if (!many) return;
          if (e.key === "ArrowLeft") go(-1);
          if (e.key === "ArrowRight") go(1);
        }}
        className="flex w-auto max-w-[min(92vw,1200px)] flex-col items-center gap-2 bg-transparent p-0 shadow-none ring-0 sm:max-w-[min(92vw,1200px)]"
      >
        <DialogTitle className="sr-only">{img?.name}</DialogTitle>
        <DialogDescription className="sr-only">{t("chat:attach.view")}</DialogDescription>
        <div className="relative">
          {url ? (
            <img
              src={url}
              alt={img?.name ?? ""}
              className="block max-h-[80vh] max-w-full rounded-xl bg-background object-contain shadow-dialog"
            />
          ) : (
            <div className="size-64 animate-pulse rounded-xl bg-secondary" />
          )}
        </div>
        <div className="flex max-w-full items-center gap-1 rounded-full bg-popover px-1.5 py-1 shadow-dialog ring-1 ring-border">
          {many ? <RoundIcon label={t("chat:attach.prev")} onClick={() => go(-1)} icon={<ChevronLeft />} /> : null}
          <span className="max-w-[50vw] truncate px-1.5 text-caption text-muted-foreground">
            {img?.name}
            {many ? <span className="ml-1.5 tabular-nums">{`${at + 1} / ${images.length}`}</span> : null}
          </span>
          {many ? <RoundIcon label={t("chat:attach.next")} onClick={() => go(1)} icon={<ChevronRight />} /> : null}
          <RoundIcon label={t("chat:attach.close")} onClick={onClose} icon={<X />} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RoundIcon({ label, onClick, icon }: { label: string; onClick(): void; icon: React.ReactNode }) {
  return (
    <Tip label={label}>
      <Button variant="ghost" size="icon-xs" aria-label={label} onClick={onClick} className="rounded-full">
        {icon}
      </Button>
    </Tip>
  );
}

/** 看一段文字（粘贴折起来的、文本文件）：输入框里的还能「放回正文」 */
export function TextDialog({
  sessionId,
  open,
  onClose,
  onPutBack,
}: {
  sessionId: string;
  open: { name: string; stored: string; lines?: number } | null;
  onClose(): void;
  onPutBack?: (text: string) => void;
}) {
  const { t } = useT();
  const text = useFileText(sessionId, open?.stored);
  return (
    <Dialog open={open !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        showCloseButton={false}
        data-text-dialog=""
        className="flex max-h-[80vh] w-[calc(100%-1.5rem)] max-w-2xl flex-col gap-3 p-4 shadow-dialog ring-border-strong sm:max-w-2xl"
      >
        <div className="flex items-center gap-2">
          <DialogTitle className="min-w-0 flex-1 truncate text-body font-semibold">{open?.name}</DialogTitle>
          {open?.lines ? (
            <DialogDescription className="shrink-0 text-caption tabular-nums">
              {t("chat:attach.lines", { lines: open.lines })}
            </DialogDescription>
          ) : (
            <DialogDescription className="sr-only">{open?.name}</DialogDescription>
          )}
          {onPutBack && text.data !== undefined ? (
            <RoundIcon
              label={t("chat:attach.putBack")}
              onClick={() => onPutBack(text.data ?? "")}
              icon={<CornerDownLeft />}
            />
          ) : null}
          <RoundIcon label={t("chat:attach.close")} onClick={onClose} icon={<X />} />
        </div>
        <pre className="m-0 min-h-24 overflow-auto rounded-lg bg-secondary/60 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words select-text">
          {text.data ?? (text.isError ? t("chat:attach.missing") : "")}
        </pre>
      </DialogContent>
    </Dialog>
  );
}
