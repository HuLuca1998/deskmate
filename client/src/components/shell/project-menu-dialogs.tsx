import { useEffect, useState } from "react";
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
import type { Project, SessionMeta } from "../../../../server/src/contract/chat/views.ts";
import { useT } from "../../i18n/use-t.ts";

interface RemoveProjectDialogProps {
  project: Project | null;
  pending: boolean;
  onClose(): void;
  onConfirm(project: Project): void;
}

/** 移除项目确认框（不使用浏览器 confirm，06-ui §5） */
export function RemoveProjectDialog({ project, pending, onClose, onConfirm }: RemoveProjectDialogProps) {
  const { t } = useT();
  return (
    <Dialog open={project !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("shell:projects.removeProjectTitle", { name: project?.name ?? "" })}</DialogTitle>
          <DialogDescription>{t("shell:projects.removeProjectNote")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            {t("shell:projects.cancel")}
          </Button>
          <Button variant="destructive" onClick={() => project && onConfirm(project)} disabled={pending}>
            {t("shell:projects.removeConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface DeleteSessionDialogProps {
  session: SessionMeta | null;
  pending: boolean;
  onClose(): void;
  onConfirm(session: SessionMeta): void;
}

/** 删除对话确认框 */
export function DeleteSessionDialog({ session, pending, onClose, onConfirm }: DeleteSessionDialogProps) {
  const { t } = useT();
  const displayName = session?.title.trim() || t("chat:untitled");
  return (
    <Dialog open={session !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("shell:projects.deleteSessionTitle", { name: displayName })}</DialogTitle>
          <DialogDescription>{t("shell:projects.deleteSessionNote")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            {t("shell:projects.cancel")}
          </Button>
          <Button variant="destructive" onClick={() => session && onConfirm(session)} disabled={pending}>
            {t("shell:projects.deleteConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface RenameSessionDialogProps {
  session: SessionMeta | null;
  pending: boolean;
  onClose(): void;
  onConfirm(session: SessionMeta, title: string): void;
}

/** 重命名对话弹窗 */
export function RenameSessionDialog({ session, pending, onClose, onConfirm }: RenameSessionDialogProps) {
  const { t } = useT();
  const [value, setValue] = useState("");
  useEffect(() => {
    if (session) setValue(session.title);
  }, [session]);

  const submit = () => {
    if (!session || pending) return;
    onConfirm(session, value.trim());
  };

  return (
    <Dialog open={session !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("shell:projects.renameSessionTitle")}</DialogTitle>
        </DialogHeader>
        <Input
          autoFocus
          value={value}
          placeholder={t("shell:projects.renamePlaceholder")}
          aria-label={t("shell:projects.renamePlaceholder")}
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
          <Button variant="outline" onClick={onClose} disabled={pending}>
            {t("shell:projects.cancel")}
          </Button>
          <Button onClick={submit} disabled={pending}>
            {t("shell:projects.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
