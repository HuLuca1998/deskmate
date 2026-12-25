import { Check, X } from "lucide-react";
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
import { TipButton } from "../tooltip.tsx";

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

/** 危险操作的确认：取消在左、红色确认在右，均用明确动词（product.md 第 124 条、06-ui §5.3） */
export function ConfirmDialog(props: Base & { title: string; note: string; confirm: string; onConfirm(): void }) {
  const { t } = useT();
  const cancel = t("shell:projects.cancel");
  return (
    <Frame {...props}>
      <DialogFooter>
        <Button variant="secondary" onClick={props.onClose} disabled={props.pending}>
          {cancel}
        </Button>
        <Button variant="destructive" onClick={props.onConfirm} disabled={props.pending}>
          {props.confirm}
        </Button>
      </DialogFooter>
    </Frame>
  );
}

/** 改名表单弹窗：底部用 ✕ / ✓ 图标按钮（06-ui §5.3） */
export function RenameDialog(props: Base & { initial: string; onConfirm(title: string): void }) {
  const { t } = useT();
  const [value, setValue] = useState(props.initial);
  // 动过输入框才提示「不能空着」：还没起名的对话一打开就是空的，那时不唠叨
  const [touched, setTouched] = useState(false);
  // 清空了不保存：悄悄变回「新对话」不是主人想要的（找茬 C20）
  const empty = value.trim() === "";
  const submit = () => {
    if (!props.pending && !empty) props.onConfirm(value.trim());
  };
  const label = t("shell:projects.renamePlaceholder");
  const cancel = t("shell:projects.cancel");
  const save = t("shell:projects.save");
  return (
    <Frame {...props} title={t("shell:projects.renameSessionTitle")}>
      <Input
        autoFocus
        value={value}
        placeholder={label}
        aria-label={label}
        className="select-text"
        onChange={(e) => {
          setTouched(true);
          setValue(e.currentTarget.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            setTouched(true);
            submit();
          }
        }}
      />
      {/* 清空了按回车没反应：说一声为什么，不让主人以为卡住了 */}
      {empty && touched ? (
        <p role="status" className="m-0 text-caption text-muted-foreground">
          {t("shell:projects.renameEmpty")}
        </p>
      ) : null}
      <DialogFooter>
        <TipButton
          label={cancel}
          variant="secondary"
          size="icon"
          onClick={props.onClose}
          disabled={props.pending}
          className="rounded-lg"
        >
          <X />
        </TipButton>
        <TipButton label={save} size="icon" onClick={submit} disabled={props.pending || empty} className="rounded-lg">
          <Check />
        </TipButton>
      </DialogFooter>
    </Frame>
  );
}
