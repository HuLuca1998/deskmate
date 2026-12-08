import { createContext, type ReactNode, useContext } from "react";
import type { OpenTarget } from "../../../../server/src/contract/open.ts";
import { fileTarget } from "../../../../server/src/contract/open.ts";
import { codeTarget } from "./open-file.ts";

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

const LINK =
  "cursor-pointer rounded-[5px] text-primary underline decoration-primary/40 underline-offset-2 outline-none hover:decoration-primary focus-visible:ring-2 focus-visible:ring-ring";

/**
 * 指着项目内文件的一段文字：点一下在右侧打开。mode 是这段文字的来历——
 * link 正文里的链接、工具给的路径（是路径就开）；code 行内代码（像文件才开）。
 * 不在这个项目里的、认不出的，原样画 fallback。
 */
export function FileRef({
  raw,
  mode,
  className,
  fallback,
  children,
}: {
  raw: string;
  mode: "link" | "code";
  className?: string;
  fallback: ReactNode;
  children: ReactNode;
}) {
  const files = useChatFiles();
  const target = files
    ? mode === "code"
      ? codeTarget(raw, files.project, files.root)
      : fileTarget(raw, files.project, files.root)
    : undefined;
  if (!files || !target) return fallback;
  return (
    <button
      type="button"
      data-file-ref={raw}
      title={raw}
      onClick={() => files.open(target)}
      className={className ?? LINK}
    >
      {children}
    </button>
  );
}
