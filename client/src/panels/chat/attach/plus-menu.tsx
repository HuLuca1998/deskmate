import { AtSign, FolderPlus, Paperclip, Plus } from "lucide-react";
import { type Ref, useImperativeHandle, useRef, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { pickFolder } from "../../../api/chat.ts";
import { FolderPickerDialog } from "../../../components/shell/folder-picker-dialog.tsx";
import { Tip } from "../../../components/tooltip.tsx";
import { useT } from "../../../i18n/use-t.ts";
import { inClient } from "../../../lib/platform.ts";

/** 输入框 ⌘U 也走这里：打开选文件框 */
export interface PlusHandle {
  pickFiles(): void;
}

const NO_PATHS: ReadonlySet<string> = new Set();

/**
 * 输入框左下的「+」（adr-031，照 Claude 桌面版的样子）：添加文件或照片、添加文件夹、引用项目里的文件。
 * 文件夹：客户端里弹系统的选文件夹框，网页里用加项目那个浏览服务这台电脑的对话框（agent 读的是这台电脑上的路径）。
 */
export function PlusMenu({
  handle,
  onFiles,
  onFolder,
  onMention,
}: {
  handle: Ref<PlusHandle>;
  onFiles(files: File[]): void;
  onFolder(path: string): void;
  onMention(): void;
}) {
  const { t } = useT();
  const input = useRef<HTMLInputElement>(null);
  const [browsing, setBrowsing] = useState(false);
  useImperativeHandle(handle, () => ({ pickFiles: () => input.current?.click() }), []);
  const addFolder = async () => {
    if (!inClient) return setBrowsing(true);
    const path = await pickFolder().catch(() => null);
    if (path) onFolder(path);
  };
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        data-composer-file-input=""
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])];
          e.currentTarget.value = "";
          if (files.length) onFiles(files);
        }}
      />
      <DropdownMenu>
        <Tip label={t("chat:attach.plus")}>
          <DropdownMenuTrigger
            aria-label={t("chat:attach.plus")}
            data-composer-plus=""
            className="dm-press flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[popup-open]:bg-secondary data-[popup-open]:text-foreground"
          >
            <Plus className="size-4" aria-hidden />
          </DropdownMenuTrigger>
        </Tip>
        <DropdownMenuContent side="top" align="start" sideOffset={8} className="min-w-60 rounded-xl p-1.5">
          <DropdownMenuItem className="gap-2.5 rounded-lg py-1.5" onClick={() => input.current?.click()}>
            <Paperclip aria-hidden />
            {t("chat:attach.add")}
            <DropdownMenuShortcut>⌘U</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem className="gap-2.5 rounded-lg py-1.5" onClick={() => void addFolder()}>
            <FolderPlus aria-hidden />
            {t("chat:attach.addFolder")}
          </DropdownMenuItem>
          <DropdownMenuItem className="gap-2.5 rounded-lg py-1.5" onClick={onMention}>
            <AtSign aria-hidden />
            {t("chat:attach.mention")}
            <DropdownMenuShortcut>@</DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {inClient ? null : (
        <FolderPickerDialog
          open={browsing}
          pending={false}
          existingPaths={NO_PATHS}
          title={t("chat:attach.addFolder")}
          onClose={() => setBrowsing(false)}
          onConfirm={(path) => {
            setBrowsing(false);
            onFolder(path);
          }}
        />
      )}
    </>
  );
}
