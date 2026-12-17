import { ImagePlus } from "lucide-react";
import { type DragEvent, useRef, useState } from "react";
import { MAX_ATTACHMENTS } from "../../../../../server/src/contract/chat/attachments.ts";
import { useT } from "../../../i18n/use-t.ts";

/**
 * 从访达、桌面拖文件进对话（adr-031 §3）：整个对话面板都能放，拖到上面盖一层「松手放进对话」。
 * 只认带文件的拖动，dockview 挪面板、文件树里拖东西不受影响；拖进来的文件夹浏览器给不出路径，单独交出名字。
 */
export function useDropZone(onDrop: (files: File[], folders: string[]) => void, enabled: boolean) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const hasFiles = (e: DragEvent) => enabled && e.dataTransfer.types.includes("Files");
  const props = {
    onDragEnter: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current += 1;
      setOver(true);
    },
    onDragOver: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setOver(false);
    },
    onDrop: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      setOver(false);
      const files: File[] = [];
      const folders: string[] = [];
      const items = [...e.dataTransfer.items];
      [...e.dataTransfer.files].forEach((f, i) => {
        if (items[i]?.webkitGetAsEntry()?.isDirectory) folders.push(f.name);
        else files.push(f);
      });
      onDrop(files, folders);
    },
  };
  return { over, props };
}

/** 盖在对话面板上的那一层：只动透明度出现，不接点击 */
export function DropOverlay({ show }: { show: boolean }) {
  const { t } = useT();
  if (!show) return null;
  return (
    <div
      data-drop-overlay=""
      aria-hidden
      className="pointer-events-none absolute inset-2 z-30 grid animate-[dm-pop-in_var(--dur-2)_var(--ease-out-soft)] place-items-center rounded-2xl border-2 border-dashed border-info-border bg-background/93"
    >
      <div className="flex flex-col items-center gap-2 text-center">
        <span className="grid size-11 place-items-center rounded-2xl bg-info-soft text-info">
          <ImagePlus className="size-5" />
        </span>
        <span className="text-body font-medium">{t("chat:attach.drop")}</span>
        <span className="text-caption text-muted-foreground">
          {t("chat:attach.dropHint", { max: MAX_ATTACHMENTS })}
        </span>
      </div>
    </div>
  );
}
