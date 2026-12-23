import { Check, LoaderCircle, Server, Terminal, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { CodexProvider } from "../../../../../server/src/contract/codex.ts";
import { useCodex } from "../../../hooks/use-codex.ts";
import { useT } from "../../../i18n/use-t.ts";
import { TipButton } from "../../tooltip.tsx";
import {
  buildProviderPatch,
  type ProviderDraft,
  providerDraftFrom,
  type TriBoolChoice,
  validateProviderDraft,
  type WireApiChoice,
} from "./codex-view.ts";

/**
 * 新增 / 编辑服务商弹窗（product.md 第 92 条）：
 * 管理 [model_providers.<id>] 的 name、base_url、wire_api、supports_websockets；
 * 对 wire_api 和 supports_websockets 保持三态（默认不写 / 具体值），避免误写入文件。
 */

interface ProviderDialogProps {
  open: boolean;
  /** undefined 表示新建，传入则为编辑现有服务商 */
  editing: CodexProvider | undefined;
  existingIds: readonly string[];
  onClose(): void;
}

function SegChoice<T extends string>(props: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange(next: T): void;
}) {
  return (
    <fieldset aria-label={props.label} className="m-0 flex flex-wrap items-center gap-1.5 border-0 p-0">
      {props.options.map((opt) => {
        const active = props.value === opt.value;
        return (
          <button
            key={opt.value || "__default__"}
            type="button"
            aria-pressed={active}
            onClick={() => props.onChange(opt.value)}
            className={cn(
              "dm-press inline-flex h-7 items-center rounded-md px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active
                ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border hover:bg-primary-hover"
                : "bg-secondary/60 text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)] hover:bg-secondary hover:text-foreground",
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </fieldset>
  );
}

export function ProviderDialog({ open, editing, existingIds, onClose }: ProviderDialogProps) {
  const { t } = useT();
  const { save } = useCodex();
  const isNew = editing === undefined;
  const [draft, setDraft] = useState<ProviderDraft>(() => providerDraftFrom(editing));
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(providerDraftFrom(editing));
    setSubmitted(false);
  }, [open, editing]);

  const errors = validateProviderDraft(draft, existingIds, isNew);
  const patch = buildProviderPatch(draft, editing);
  const canSubmit = Object.keys(errors).length === 0 && patch !== undefined && !save.pending;

  const submit = async () => {
    setSubmitted(true);
    if (!canSubmit || !patch) return;
    const ok = await save.run({ providers: [patch] });
    if (ok) {
      toast.success(t("settings:codex.providers.dialog.saved"));
      onClose();
    }
  };

  /** 填完按回车就保存，和别的表单弹窗一样（输入法选字时的回车不算） */
  const submitOnEnter = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void submit();
  };

  const idError =
    submitted || draft.id.length > 0
      ? errors.id === "required"
        ? t("settings:codex.providers.dialog.idRequired")
        : errors.id === "invalid"
          ? t("settings:codex.providers.dialog.idInvalid")
          : errors.id === "duplicate"
            ? t("settings:codex.providers.dialog.idDuplicate")
            : undefined
      : undefined;

  const urlError =
    (submitted || draft.baseUrl.length > 0) && errors.baseUrl
      ? t("settings:codex.providers.dialog.baseUrlInvalid")
      : undefined;

  const wireOptions: ReadonlyArray<{ value: WireApiChoice; label: string }> = [
    { value: "", label: t("settings:codex.providers.dialog.default") },
    { value: "responses", label: "responses" },
    { value: "chat", label: "chat" },
  ];

  const wsOptions: ReadonlyArray<{ value: TriBoolChoice; label: string }> = [
    { value: "", label: t("settings:codex.providers.dialog.default") },
    { value: "on", label: t("settings:codex.providers.dialog.on") },
    { value: "off", label: t("settings:codex.providers.dialog.off") },
  ];

  return (
    <Dialog open={open} onOpenChange={(v) => !v && !save.pending && onClose()}>
      <DialogContent showCloseButton={false} className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/12 text-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_24%,transparent)]">
              <Server className="size-4" aria-hidden />
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <DialogTitle className="text-sm font-semibold">
                {t(isNew ? "settings:codex.providers.dialog.addTitle" : "settings:codex.providers.dialog.editTitle")}
              </DialogTitle>
              <DialogDescription className="text-xs">{t("settings:codex.providers.dialog.note")}</DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="flex flex-col gap-3.5 py-1">
          {/* ID */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="codex-provider-id" className="text-xs font-medium text-foreground">
              {t("settings:codex.providers.dialog.id")}
            </label>
            {isNew ? (
              <Input
                onKeyDown={submitOnEnter}
                id="codex-provider-id"
                autoFocus
                value={draft.id}
                aria-invalid={Boolean(idError)}
                placeholder={t("settings:codex.providers.dialog.idPlaceholder")}
                onChange={(e) => setDraft((d) => ({ ...d, id: e.currentTarget.value }))}
                className="h-8 font-mono text-xs select-text md:text-xs"
              />
            ) : (
              <code className="inline-flex h-8 items-center rounded-lg bg-secondary/60 px-2.5 font-mono text-xs text-foreground/90 shadow-[inset_0_0_0_1px_var(--border)] select-text">
                {editing.id}
              </code>
            )}
            {idError ? <span className="text-caption text-destructive">{idError}</span> : null}
          </div>

          {/* 显示名称 */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="codex-provider-name" className="text-xs font-medium text-foreground">
              {t("settings:codex.providers.dialog.name")}
            </label>
            <Input
              onKeyDown={submitOnEnter}
              id="codex-provider-name"
              autoFocus={!isNew}
              value={draft.name}
              aria-invalid={Boolean(errors.name)}
              placeholder={t("settings:codex.providers.dialog.namePlaceholder")}
              onChange={(e) => setDraft((d) => ({ ...d, name: e.currentTarget.value }))}
              className="h-8 text-xs select-text md:text-xs"
            />
            {errors.name ? (
              <span className="text-caption text-destructive">{t("settings:codex.providers.dialog.nameInvalid")}</span>
            ) : null}
          </div>

          {/* 接口地址 */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="codex-provider-url" className="text-xs font-medium text-foreground">
              {t("settings:codex.providers.dialog.baseUrl")}
            </label>
            <Input
              onKeyDown={submitOnEnter}
              id="codex-provider-url"
              value={draft.baseUrl}
              aria-invalid={Boolean(urlError)}
              placeholder={t("settings:codex.providers.dialog.baseUrlPlaceholder")}
              onChange={(e) => setDraft((d) => ({ ...d, baseUrl: e.currentTarget.value }))}
              className="h-8 font-mono text-xs select-text"
            />
            {urlError ? <span className="text-caption text-destructive">{urlError}</span> : null}
          </div>

          {/* 协议 */}
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-foreground">{t("settings:codex.providers.dialog.wireApi")}</span>
            <SegChoice
              label={t("settings:codex.providers.dialog.wireApi")}
              value={draft.wireApi}
              options={wireOptions}
              onChange={(wireApi) => setDraft((d) => ({ ...d, wireApi }))}
            />
          </div>

          {/* WebSockets */}
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-foreground">
              {t("settings:codex.providers.dialog.websockets")}
            </span>
            <SegChoice
              label={t("settings:codex.providers.dialog.websockets")}
              value={draft.supportsWebsockets}
              options={wsOptions}
              onChange={(supportsWebsockets) => setDraft((d) => ({ ...d, supportsWebsockets }))}
            />
          </div>

          {editing?.authCommand ? (
            <div className="flex items-start gap-2 rounded-lg bg-secondary/50 px-3 py-2 text-caption leading-snug text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">
              <Terminal className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
              <span>{t("settings:codex.providers.dialog.authCommandNote")}</span>
            </div>
          ) : null}

          {submitted && errors.form === "empty" ? (
            <span className="text-caption text-destructive">{t("settings:codex.providers.dialog.emptyError")}</span>
          ) : null}
        </div>

        <DialogFooter>
          <TipButton
            label={t("settings:codex.providers.dialog.cancel")}
            variant="secondary"
            size="icon"
            onClick={onClose}
            disabled={save.pending}
            className="rounded-lg"
          >
            <X />
          </TipButton>
          <TipButton
            label={t("settings:codex.providers.dialog.save")}
            size="icon"
            aria-busy={save.pending || undefined}
            onClick={() => void submit()}
            disabled={!canSubmit}
            className="rounded-lg"
          >
            {save.pending ? <LoaderCircle className="animate-spin" /> : <Check />}
          </TipButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
