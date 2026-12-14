import { useQuery } from "@tanstack/react-query";
import { FileText, Folder, PanelRight } from "lucide-react";
import { createContext, type ReactNode, useContext } from "react";
import { cn } from "@/lib/utils";
import { fileTarget, type OpenTarget } from "../../../../server/src/contract/open.ts";
import { pathKind } from "../../api/chat.ts";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { qk } from "../../lib/query-keys.ts";
import { codeTarget, splitRefLabel } from "./open-file.ts";

/**
 * 这个对话里的文件怎么点开（adr-022 §5）：对话面板把「哪个项目、根在哪、交给谁」放在这里，
 * 正文、工具卡里凡是指着项目内文件的地方都从这里拿，不用一层层传。
 * 没有它（固定到桌面的小窗口、测试）时一律当普通文字。
 */
export interface ChatFiles {
  project: string;
  root: string | undefined;
  /** 交给外壳的打开中介；谁来显示、开在哪由宿主定 */
  open(target: OpenTarget): void;
}

const Files = createContext<ChatFiles | null>(null);
export const ChatFilesProvider = Files.Provider;
export const useChatFiles = () => useContext(Files);

export type FileRefVariant = "link" | "code" | "chip" | "row";

/** 给定原始文字与模式，解析出当前对话项目内的打开目标；不可打开时返回 undefined */
export function useFileTarget(raw: string | undefined, mode: "link" | "code"): OpenTarget | undefined {
  const files = useChatFiles();
  if (!files || !raw) return undefined;
  return mode === "code" ? codeTarget(raw, files.project, files.root) : fileTarget(raw, files.project, files.root);
}

const BASE = "dm-press group/ref max-w-full cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring";

const VARIANT: Record<FileRefVariant, string> = {
  // 正文链接：淡强调底 + 细边 + 文件小图标，告别满屏下划线，和外链下划线区分开
  link: "inline-flex items-center gap-1 rounded-sm border border-primary/20 bg-primary/10 px-1.5 py-px align-[-0.18em] leading-[1.35] font-medium text-foreground hover:border-primary/40 hover:bg-primary/16",
  // 反引号路径：保住行内代码的等宽与次级底色，加细边与文件小图标标出「可点开」
  code: "inline-flex items-center gap-1 rounded-sm border border-border bg-secondary/85 px-1.5 py-px align-[-0.18em] font-mono text-[0.9em] leading-[1.35] text-foreground hover:border-primary/40 hover:bg-primary/12",
  // 工具卡附属路径芯片：紧凑等宽，悬停转强调浅底
  chip: "inline-flex items-center gap-1 rounded-sm border border-border/80 bg-secondary/65 px-1.5 py-0.5 font-mono text-caption text-foreground/90 hover:border-primary/40 hover:bg-primary/12 hover:text-foreground",
  // 编辑卡 / Diff 行头文件名：只占文件名自身宽度，与同行右侧的展开钮互斥、不嵌套
  row: "flex h-full min-w-0 shrink items-center gap-2 rounded-md text-left font-mono text-xs text-foreground/90 underline-offset-2 hover:text-primary hover:underline",
};

function RefLabel({ children }: { children: ReactNode }) {
  if (typeof children !== "string") return children;
  const { main, suffix } = splitRefLabel(children);
  return suffix ? (
    <>
      {main}
      <span className="font-normal text-muted-foreground tabular-nums">{suffix}</span>
    </>
  ) : (
    main
  );
}

/**
 * 指着项目内文件的一段文字：点一下在右侧打开。mode 是这段文字的来历——
 * link 正文里的链接、工具给的路径（是路径就开）；code 行内代码（像文件才开）。
 * 不在这个项目里的、认不出的，原样画 fallback。
 */
export function FileRef({
  raw,
  mode,
  variant = mode === "code" ? "code" : "link",
  icon,
  className,
  fallback,
  children,
}: {
  raw: string;
  mode: "link" | "code";
  variant?: FileRefVariant;
  icon?: ReactNode;
  className?: string;
  fallback: ReactNode;
  children: ReactNode;
}) {
  const { t } = useT();
  const files = useChatFiles();
  const target = useFileTarget(raw, mode);
  // 不带行号的路径可能是文件夹：问一下（本机、很快、按路径缓存），是文件夹就画文件夹图标、提示说在文件树里展开
  const maybeFolder = !!files && target?.kind === "file" && target.line === undefined;
  const kind = useQuery({
    queryKey: qk.pathKind(files?.project ?? "", target && "path" in target ? target.path : ""),
    queryFn: () => pathKind(files?.project ?? "", target && "path" in target ? target.path : ""),
    enabled: maybeFolder,
    staleTime: 30_000,
  }).data;
  if (!files || !target) return fallback;
  const folder = maybeFolder && kind === "dir";
  const display = target.kind === "file" ? (target.line ? `${target.path}:${target.line}` : target.path) : raw;
  const tip = t(folder ? "chat:file.revealFolder" : "chat:file.openInSide", { path: display });
  const Glyph = folder ? Folder : FileText;
  return (
    <Tip label={tip}>
      <button
        type="button"
        data-file-ref={raw}
        aria-label={tip}
        onClick={() => files.open(target)}
        className={cn(BASE, VARIANT[variant], className)}
      >
        {icon ?? (
          <Glyph
            aria-hidden
            className={cn(
              "size-3 shrink-0 transition-colors duration-(--dur-1)",
              variant === "link" ? "text-primary" : "text-primary/75 group-hover/ref:text-primary",
            )}
          />
        )}
        <span className="min-w-0 truncate">
          <RefLabel>{children}</RefLabel>
        </span>
        {variant === "row" ? (
          <PanelRight
            aria-hidden
            className="size-3 shrink-0 opacity-0 transition-opacity duration-(--dur-1) group-hover/ref:opacity-75 group-focus-visible/ref:opacity-75"
          />
        ) : null}
      </button>
    </Tip>
  );
}
