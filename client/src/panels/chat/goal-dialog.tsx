import { Check, LoaderCircle, Plus, Terminal, Trash2, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { type Goal, OVERALL_CRITERION } from "../../../../server/src/contract/chat/goal.ts";
import type { GoalDraft } from "../../api/dispatch.ts";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { parseOptionalBudget } from "./goal-view.ts";

/**
 * 设定 / 修改主对话目标弹窗（adr-026 §3.14，product.md 第 128 条）：
 * 最终目标、一条条完成标准（可选由 Deskmate 自己跑的命令）、预算（最多轮数、最多分钟数，均可留空）。
 * 表单弹窗底部用 ✕ / ✓ 图标按钮（06-ui §5.3）。
 */

interface CriterionRow {
  key: number;
  text: string;
  command: string;
}

interface GoalDialogProps {
  open: boolean;
  initial: Goal | null;
  pending: boolean;
  onClose(): void;
  onSave(draft: Omit<GoalDraft, "session">): Promise<boolean>;
}

let rowSeq = 1;
const makeRow = (text = "", command = ""): CriterionRow => ({ key: rowSeq++, text, command });

export function GoalDialog({ open, initial, pending, onClose, onSave }: GoalDialogProps) {
  const { t } = useT();
  const baseId = useId();
  const editing = initial !== null;
  const [objective, setObjective] = useState("");
  const [rows, setRows] = useState<CriterionRow[]>([makeRow()]);
  const [maxTurns, setMaxTurns] = useState("");
  const [maxMinutes, setMaxMinutes] = useState("");

  useEffect(() => {
    if (!open) return;
    setObjective(initial?.objective ?? "");
    setRows(
      initial && initial.criteria.length > 0
        ? initial.criteria.map((c) => makeRow(c.text === OVERALL_CRITERION ? "" : c.text, c.command ?? ""))
        : [makeRow()],
    );
    setMaxTurns(initial?.maxTurns !== undefined ? String(initial.maxTurns) : "");
    setMaxMinutes(initial?.maxMinutes !== undefined ? String(initial.maxMinutes) : "");
  }, [open, initial]);

  const turns = parseOptionalBudget(maxTurns);
  const minutes = parseOptionalBudget(maxMinutes);
  const valid = objective.trim().length > 0 && turns !== null && minutes !== null;

  const updateRow = (key: number, patch: Partial<Pick<CriterionRow, "text" | "command">>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const removeRow = (key: number) =>
    setRows((prev) => (prev.length > 1 ? prev.filter((r) => r.key !== key) : [makeRow()]));

  const submit = async () => {
    if (!valid || pending) return;
    const criteria = rows
      .map((r) => ({ text: r.text.trim(), command: r.command.trim() }))
      .filter((r) => r.text.length > 0)
      .map((r) => (r.command ? { text: r.text, command: r.command } : r.text));
    const ok = await onSave({
      objective: objective.trim(),
      ...(criteria.length > 0 ? { criteria } : {}),
      ...(turns !== undefined ? { maxTurns: turns } : {}),
      ...(minutes !== undefined ? { maxMinutes: minutes } : {}),
    });
    if (ok) onClose();
  };

  const cancelLabel = t("dispatch:goal.cancel");
  const saveLabel = t("dispatch:goal.save");

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        showCloseButton={false}
        data-goal-dialog=""
        // ⌘回车（Windows 上 Ctrl+回车）在哪一格都能保存（找茬 C26）
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void submit();
          }
        }}
        className="flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        <DialogHeader className="shrink-0 border-b border-border px-4 py-3.5">
          <DialogTitle>{t(editing ? "dispatch:goal.dialog.editTitle" : "dispatch:goal.dialog.title")}</DialogTitle>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 py-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground">{t("dispatch:goal.dialog.objective")}</span>
            <textarea
              autoFocus
              rows={3}
              value={objective}
              maxLength={8000}
              data-goal-objective=""
              placeholder={t("dispatch:goal.dialog.objectivePlaceholder")}
              onChange={(e) => setObjective(e.currentTarget.value)}
              className="w-full resize-y rounded-lg border border-input bg-transparent px-2.5 py-2 text-base leading-relaxed text-foreground outline-none placeholder:text-placeholder focus-visible:ring-2 focus-visible:ring-ring select-text sm:text-xs"
            />
          </label>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">{t("dispatch:goal.dialog.criteria")}</span>
              <Tip label={t("dispatch:goal.dialog.addCriterion")}>
                <Button
                  type="button"
                  variant="secondary"
                  size="icon-xs"
                  data-goal-add-criterion=""
                  aria-label={t("dispatch:goal.dialog.addCriterion")}
                  disabled={rows.length >= 50}
                  onClick={() => setRows((prev) => [...prev, makeRow()])}
                  className="dm-touch-target rounded-sm"
                >
                  <Plus />
                </Button>
              </Tip>
            </div>

            <div className="flex flex-col gap-2">
              {rows.map((row, idx) => (
                <div
                  key={row.key}
                  className="flex flex-col gap-1.5 rounded-lg bg-secondary/25 p-2.5 ring-1 ring-inset ring-border"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="w-4 shrink-0 text-right text-2xs text-muted-foreground tabular-nums">
                      {idx + 1}
                    </span>
                    <Input
                      value={row.text}
                      maxLength={1000}
                      placeholder={t("dispatch:goal.dialog.criterionPlaceholder")}
                      onChange={(e) => updateRow(row.key, { text: e.currentTarget.value })}
                      className="h-7 flex-1 text-base select-text sm:text-xs"
                    />
                    <Tip label={t("dispatch:goal.dialog.removeCriterion")}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t("dispatch:goal.dialog.removeCriterion")}
                        onClick={() => removeRow(row.key)}
                        className="dm-touch-target shrink-0 rounded-sm text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                      >
                        <Trash2 />
                      </Button>
                    </Tip>
                  </div>
                  <div className="flex items-center gap-1.5 pl-5">
                    <Terminal className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <Input
                      value={row.command}
                      maxLength={2000}
                      placeholder={t("dispatch:goal.dialog.commandPlaceholder")}
                      onChange={(e) => updateRow(row.key, { command: e.currentTarget.value })}
                      className="h-7 flex-1 font-mono text-base select-text sm:text-caption"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground">{t("dispatch:goal.dialog.budget")}</span>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <label htmlFor={`${baseId}-turns`} className="text-caption text-muted-foreground">
                  {t("dispatch:goal.dialog.maxTurns")}
                </label>
                <Input
                  id={`${baseId}-turns`}
                  type="number"
                  min={1}
                  max={100000}
                  value={maxTurns}
                  placeholder={t("dispatch:goal.dialog.maxTurnsPlaceholder")}
                  onChange={(e) => setMaxTurns(e.currentTarget.value)}
                  className="h-8 font-mono text-base tabular-nums select-text sm:text-xs"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor={`${baseId}-minutes`} className="text-caption text-muted-foreground">
                  {t("dispatch:goal.dialog.maxMinutes")}
                </label>
                <Input
                  id={`${baseId}-minutes`}
                  type="number"
                  min={1}
                  max={100000}
                  value={maxMinutes}
                  placeholder={t("dispatch:goal.dialog.maxMinutesPlaceholder")}
                  onChange={(e) => setMaxMinutes(e.currentTarget.value)}
                  className="h-8 font-mono text-base tabular-nums select-text sm:text-xs"
                />
              </div>
            </div>
          </div>
        </div>

        <DialogFooter className="m-0 shrink-0 border-t border-border bg-muted/40 px-4 py-3">
          <Tip label={cancelLabel}>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              aria-label={cancelLabel}
              disabled={pending}
              onClick={onClose}
              className="dm-touch-target rounded-lg"
            >
              <X />
            </Button>
          </Tip>
          <Tip label={saveLabel}>
            <Button
              type="button"
              size="icon"
              data-goal-save=""
              aria-label={saveLabel}
              aria-busy={pending}
              disabled={!valid || pending}
              onClick={() => void submit()}
              className="dm-touch-target rounded-lg"
            >
              {pending ? <LoaderCircle className="animate-spin" /> : <Check />}
            </Button>
          </Tip>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
