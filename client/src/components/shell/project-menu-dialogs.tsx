import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useT } from "../../i18n/use-t.ts";

/** 项目菜单的弹窗（不用浏览器的 confirm，06-ui §5）：确认移除项目、删除对话，和给对话改名 */

interface Base {
  open: boolean;
  pending: boolean;
  onClose(): void;
}

function Frame({ open, onClose, title, note, children }: Base & { title: string; note?: string; children: ReactNode }) {
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent showCloseButton={false} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {note ? <DialogDescription>{note}</DialogDescription> : null}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** 危险操作的确认：标题、说明、红色的确认按钮 */
export function ConfirmDialog(props: Base & { title: string; note: string; confirm: string; onConfirm(): void }) {
  const { t } = useT();
  return (
    <Frame {...props}>
      <DialogFooter>
        <Button variant="outline" onClick={props.onClose} disabled={props.pending}>
          {t("shell:projects.cancel")}
        </Button>
        <Button variant="destructive" onClick={props.onConfirm} disabled={props.pending}>
          {props.confirm}
        </Button>
      </DialogFooter>
    </Frame>
  );
}

/** 改名：每次打开从当前标题开始（父组件按对话换 key） */
export function RenameDialog(props: Base & { initial: string; onConfirm(title: string): void }) {
  const { t } = useT();
  const [value, setValue] = useState(props.initial);
  const submit = () => {
    if (!props.pending) props.onConfirm(value.trim());
  };
  const label = t("shell:projects.renamePlaceholder");
  return (
    <Frame {...props} title={t("shell:projects.renameSessionTitle")}>
      <Input
        autoFocus
        value={value}
        placeholder={label}
        aria-label={label}
        className="select-text"
        onChange={(e) => setValue(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
      />
      <DialogFooter>
        <Button variant="outline" onClick={props.onClose} disabled={props.pending}>
          {t("shell:projects.cancel")}
        </Button>
        <Button onClick={submit} disabled={props.pending}>
          {t("shell:projects.save")}
        </Button>
      </DialogFooter>
    </Frame>
  );
}
