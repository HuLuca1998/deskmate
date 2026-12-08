import { ChevronRight, Files, FileText, Pencil } from "lucide-react";
import { memo, useState } from "react";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import { fileLabels, type TurnFile } from "./open-file.ts";
import { useChatFiles } from "./open-file-context.tsx";

/**
 * 轮末「本轮涉及 N 个文件」（设计稿 A 第 4 条、adr-020 §6）：
 * 一轮结束后摆在最后一条 agent 消息下面，可折叠，按 turnFiles 顺序列出本轮涉及的项目内文件；
 * 改过的用强调色细边与铅笔图标突出，只读过的退为次要灰底与文档图标；明确不写 +N −N 行数。
 */
export const TurnFiles = memo(function TurnFiles({ files }: { files: readonly TurnFile[] }) {
  const { t } = useT();
  const chatFiles = useChatFiles();
  const [open, setOpen] = useState(true);
  if (!chatFiles || files.length === 0) return null;
  const paths = files.map((f) => (f.target.kind === "file" ? f.target.path : ""));
  const labels = fileLabels(paths);
  return (
    <section data-turn-files className="min-w-0 rounded-lg border border-border/75 bg-secondary/25 px-2.5 py-1.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-6 w-full cursor-pointer items-center gap-1.5 rounded-sm px-0.5 text-left text-[12px] text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Files className="size-3.5 shrink-0 opacity-75" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-medium">
          {t("chat:turnFiles.title", { count: files.length })}
        </span>
        <ChevronRight
          aria-hidden
          className={cn("size-3.5 shrink-0 opacity-50 transition-transform duration-(--dur-1)", open && "rotate-90")}
        />
      </button>
      {open ? (
        <div className="mt-1.5 flex flex-wrap gap-1.5 animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] motion-reduce:animate-none">
          {files.map((f, i) => {
            const path = paths[i] ?? "";
            const label = labels[i] ?? path;
            const status = t(f.edited ? "chat:turnFiles.edited" : "chat:turnFiles.read");
            const tip = t("chat:turnFiles.openItem", { path, status });
            return (
              <button
                key={path}
                type="button"
                data-turn-file={path}
                data-turn-file-edited={f.edited ? "true" : "false"}
                title={tip}
                aria-label={tip}
                onClick={() => chatFiles.open(f.target)}
                className={cn(
                  "group/tf inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11.5px] transition-[color,background-color,border-color,transform,translate,scale] duration-(--dur-1) outline-none active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-ring",
                  f.edited
                    ? "border-primary/25 bg-primary/[0.08] font-medium text-foreground hover:border-primary/45 hover:bg-primary/14"
                    : "border-border/80 bg-secondary/55 text-muted-foreground hover:border-border hover:bg-secondary hover:text-foreground",
                )}
              >
                {f.edited ? (
                  <Pencil className="size-3 shrink-0 text-primary" aria-hidden />
                ) : (
                  <FileText
                    aria-hidden
                    className="size-3 shrink-0 opacity-70 transition-opacity duration-(--dur-1) group-hover/tf:opacity-100"
                  />
                )}
                <span className="min-w-0 truncate">{label}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </section>
  );
});
