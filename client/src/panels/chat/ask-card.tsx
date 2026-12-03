import { Ban, Check, CheckCheck, Clock, ShieldAlert, X } from "lucide-react";
import { memo, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { AskAnswer, FormValue, PermissionKind } from "../../../../server/src/contract/chat/events.ts";
import type { ChatItem } from "../../../../server/src/contract/chat/fold.ts";
import { describeForm, type FormField } from "../../../../server/src/contract/chat/form.ts";
import { useT } from "../../i18n/use-t.ts";
import { toolIconOf } from "./tool-card.tsx";

export type AskItem = Extract<ChatItem, { kind: "ask" }>;

const isAllow = (kind: PermissionKind) => kind === "allow_once" || kind === "allow_always";

function initialFormState(fields: readonly FormField[]): Record<string, FormValue | string> {
  const state: Record<string, FormValue | string> = {};
  for (const f of fields) {
    if (f.type === "multi") state[f.name] = Array.isArray(f.default) ? f.default : [];
    else if (f.type === "boolean") state[f.name] = typeof f.default === "boolean" ? f.default : false;
    else if (f.type === "number") state[f.name] = typeof f.default === "number" ? String(f.default) : "";
    else state[f.name] = typeof f.default === "string" ? f.default : "";
  }
  return state;
}

function summarizeFormAnswer(
  fields: readonly FormField[],
  content: Record<string, FormValue> | undefined,
  yesText: string,
  noText: string,
): string {
  if (!content) return "";
  const parts: string[] = [];
  for (const f of fields) {
    if (f.noteFor) continue;
    const val = content[f.name];
    if (val === undefined) continue;
    if (f.type === "single" && typeof val === "string") {
      const opt = f.options.find((o) => o.value === val);
      parts.push(opt?.label ?? val);
    } else if (f.type === "multi" && Array.isArray(val)) {
      const labels = val.map((v) => f.options.find((o) => o.value === v)?.label ?? v);
      if (labels.length > 0) parts.push(labels.join(", "));
    } else if (f.type === "boolean" && typeof val === "boolean") {
      parts.push(`${f.title}: ${val ? yesText : noText}`);
    } else if (typeof val === "number") {
      parts.push(String(val));
    } else if (typeof val === "string" && val.trim()) {
      parts.push(f.secret ? "••••" : val.trim());
    }
  }
  return parts.join(" · ");
}

function FormAskBody({
  itemId,
  message,
  schema,
  pending,
  onAnswer,
}: {
  itemId: string;
  message: string;
  schema: Record<string, unknown>;
  pending: boolean;
  onAnswer(id: string, answer: AskAnswer): void;
}) {
  const { t } = useT();
  const fields = useMemo(() => describeForm(schema), [schema]);
  const visibleFields = useMemo(() => fields.filter((f) => !f.noteFor), [fields]);
  const [values, setValues] = useState<Record<string, FormValue | string>>(() => initialFormState(fields));

  const setField = (name: string, next: FormValue | string) => {
    setValues((prev) => ({ ...prev, [name]: next }));
  };

  const canSubmit = useMemo(() => {
    for (const f of visibleFields) {
      const raw = values[f.name];
      if (f.type === "single") {
        const s = typeof raw === "string" ? raw : "";
        if (f.required && !s) return false;
      } else if (f.type === "multi") {
        const list = Array.isArray(raw) ? raw : [];
        if (f.required && list.length === 0) return false;
        if (f.min !== undefined && list.length < f.min) return false;
        if (f.max !== undefined && list.length > f.max) return false;
      } else if (f.type === "number") {
        const s = typeof raw === "string" ? raw.trim() : "";
        if (f.required && s === "") return false;
        if (s !== "") {
          const n = Number(s);
          if (!Number.isFinite(n)) return false;
          if (f.min !== undefined && n < f.min) return false;
          if (f.max !== undefined && n > f.max) return false;
        }
      } else if (f.type === "text") {
        const s = typeof raw === "string" ? raw : "";
        if (f.required && s.trim().length === 0) return false;
        if (s.length > 0 && f.min !== undefined && s.length < f.min) return false;
        if (f.max !== undefined && s.length > f.max) return false;
      }
    }
    return true;
  }, [visibleFields, values]);

  const handleSubmit = () => {
    if (!canSubmit || pending) return;
    const content: Record<string, FormValue> = {};
    for (const f of visibleFields) {
      const raw = values[f.name];
      if (f.type === "single") {
        if (typeof raw === "string" && raw) content[f.name] = raw;
      } else if (f.type === "multi") {
        const list = Array.isArray(raw) ? raw : [];
        if (list.length > 0 || f.required) content[f.name] = list;
      } else if (f.type === "boolean") {
        content[f.name] = Boolean(raw);
      } else if (f.type === "number") {
        const s = typeof raw === "string" ? raw.trim() : "";
        if (s !== "") {
          const n = Number(s);
          if (Number.isFinite(n)) content[f.name] = n;
        }
      } else if (f.type === "text") {
        if (typeof raw === "string" && (raw.length > 0 || f.required)) content[f.name] = raw;
      }
      if (f.other) {
        const note = values[f.other];
        if (typeof note === "string" && note.trim().length > 0) content[f.other] = note.trim();
      }
    }
    onAnswer(itemId, { kind: "form", action: "accept", content });
  };

  return (
    <div className="flex flex-col gap-3.5">
      {message ? <p className="m-0 text-[13.5px] leading-relaxed text-foreground select-text">{message}</p> : null}

      <div className="flex flex-col gap-4">
        {visibleFields.map((field) => {
          const raw = values[field.name];
          const otherVal =
            field.other && typeof values[field.other] === "string" ? (values[field.other] as string) : "";

          return (
            <div key={field.name} className="flex flex-col gap-2">
              {field.type !== "boolean" ? (
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[13px] font-medium text-foreground select-text">
                      {field.title}
                      {field.required ? (
                        <>
                          <span className="ml-1 text-primary" aria-hidden>
                            *
                          </span>
                          <span className="sr-only">{t("chat:ask.required")}</span>
                        </>
                      ) : null}
                    </span>
                    {field.description ? (
                      <span className="text-xs text-muted-foreground select-text">{field.description}</span>
                    ) : null}
                  </div>
                  {field.type === "multi" && (field.min !== undefined || field.max !== undefined) ? (
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {field.max !== undefined
                        ? t("chat:ask.multiLimit", { max: field.max })
                        : field.min !== undefined
                          ? t("chat:ask.multiMin", { min: field.min })
                          : null}
                    </span>
                  ) : null}
                </div>
              ) : null}

              {field.type === "single" ? (
                <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
                  <legend className="sr-only">{field.title}</legend>
                  {field.options.map((opt) => {
                    const selected = raw === opt.value;
                    return (
                      <label
                        key={opt.value}
                        className={cn(
                          "flex cursor-pointer items-start gap-3 rounded-xl px-3.5 py-2.5 text-left transition-[background-color,border-color,transform] duration-(--dur-1) focus-within:ring-2 focus-within:ring-ring active:scale-[0.99]",
                          pending && "pointer-events-none opacity-60",
                          selected
                            ? "bg-primary/12 shadow-[inset_0_0_0_1.5px_var(--primary)]"
                            : "bg-secondary/45 shadow-[inset_0_0_0_1px_var(--border)] hover:bg-secondary/80",
                        )}
                      >
                        <input
                          type="radio"
                          name={`${itemId}-${field.name}`}
                          value={opt.value}
                          checked={selected}
                          disabled={pending}
                          onChange={() => setField(field.name, opt.value)}
                          className="sr-only"
                        />
                        <span
                          aria-hidden
                          className={cn(
                            "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border transition-colors",
                            selected
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-muted-foreground/45",
                          )}
                        >
                          {selected ? <i className="size-1.5 rounded-full bg-current" /> : null}
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="text-[13px] font-medium text-foreground">{opt.label}</span>
                          {opt.description ? (
                            <span className="text-xs leading-snug text-muted-foreground">{opt.description}</span>
                          ) : null}
                        </span>
                      </label>
                    );
                  })}
                </fieldset>
              ) : null}

              {field.type === "multi" ? (
                <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
                  <legend className="sr-only">{field.title}</legend>
                  {field.options.map((opt) => {
                    const list = Array.isArray(raw) ? raw : [];
                    const checked = list.includes(opt.value);
                    const atMax = !checked && field.max !== undefined && list.length >= field.max;
                    return (
                      <label
                        key={opt.value}
                        className={cn(
                          "flex cursor-pointer items-start gap-3 rounded-xl px-3.5 py-2.5 text-left transition-[background-color,border-color,transform] duration-(--dur-1) focus-within:ring-2 focus-within:ring-ring active:scale-[0.99]",
                          (pending || atMax) && "pointer-events-none opacity-45",
                          checked
                            ? "bg-primary/12 shadow-[inset_0_0_0_1.5px_var(--primary)]"
                            : "bg-secondary/45 shadow-[inset_0_0_0_1px_var(--border)] hover:bg-secondary/80",
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={pending || atMax}
                          onChange={() => {
                            const next = checked ? list.filter((v) => v !== opt.value) : [...list, opt.value];
                            setField(field.name, next);
                          }}
                          className="sr-only"
                        />
                        <span
                          aria-hidden
                          className={cn(
                            "mt-0.5 grid size-4 shrink-0 place-items-center rounded-[5px] border transition-colors",
                            checked
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-muted-foreground/45",
                          )}
                        >
                          {checked ? <Check className="size-3 stroke-[2.5]" /> : null}
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="text-[13px] font-medium text-foreground">{opt.label}</span>
                          {opt.description ? (
                            <span className="text-xs leading-snug text-muted-foreground">{opt.description}</span>
                          ) : null}
                        </span>
                      </label>
                    );
                  })}
                </fieldset>
              ) : null}

              {field.type === "text" ? (
                <Input
                  type={field.secret ? "password" : "text"}
                  value={typeof raw === "string" ? raw : ""}
                  disabled={pending}
                  placeholder={t("chat:ask.textPlaceholder")}
                  aria-label={field.title}
                  className="select-text"
                  onChange={(e) => setField(field.name, e.currentTarget.value)}
                />
              ) : null}

              {field.type === "number" ? (
                <Input
                  type="number"
                  min={field.min}
                  max={field.max}
                  value={typeof raw === "string" ? raw : ""}
                  disabled={pending}
                  placeholder={t("chat:ask.numberPlaceholder")}
                  aria-label={field.title}
                  className="font-mono select-text"
                  onChange={(e) => setField(field.name, e.currentTarget.value)}
                />
              ) : null}

              {field.type === "boolean" ? (
                <div className="flex items-center justify-between gap-3 rounded-xl bg-secondary/45 px-3.5 py-2.5 shadow-[inset_0_0_0_1px_var(--border)]">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-[13px] font-medium text-foreground">{field.title}</span>
                    {field.description ? (
                      <span className="text-xs text-muted-foreground">{field.description}</span>
                    ) : null}
                  </div>
                  <Switch
                    checked={Boolean(raw)}
                    disabled={pending}
                    aria-label={field.title}
                    onCheckedChange={(checked) => setField(field.name, checked)}
                  />
                </div>
              ) : null}

              {field.other ? (
                <Input
                  value={otherVal}
                  disabled={pending}
                  placeholder={t("chat:ask.otherPlaceholder")}
                  aria-label={t("chat:ask.otherPlaceholder")}
                  className="h-8 text-xs select-text md:text-xs"
                  onChange={(e) => field.other && setField(field.other, e.currentTarget.value)}
                />
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-end gap-2 pt-1">
        <Button
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => onAnswer(itemId, { kind: "form", action: "decline" })}
        >
          {t("chat:ask.decline")}
        </Button>
        <Button size="sm" disabled={!canSubmit || pending} onClick={handleSubmit}>
          {t("chat:ask.submit")}
        </Button>
      </div>
    </div>
  );
}

/**
 * 交互卡片（adr-017 §5，product.md 第 90 条）：
 * pending 态醒目展示权限卡/决策卡/多选卡/表单；答完收成一行摘要；失效与取消温和降噪。
 */
export const AskCard = memo(function AskCard({
  item,
  pending,
  onAnswer,
}: {
  item: AskItem;
  pending: boolean;
  onAnswer(id: string, answer: AskAnswer): void;
}) {
  const { t } = useT();
  const { ask, state, answer } = item;

  if (state === "expired") {
    return (
      <div className="flex items-center gap-2 rounded-xl bg-secondary/40 px-3.5 py-2 text-xs text-muted-foreground opacity-75 shadow-[inset_0_0_0_1px_var(--border)]">
        <Clock className="size-3.5 shrink-0" aria-hidden />
        <span>{t("chat:ask.expired")}</span>
      </div>
    );
  }

  if (state === "cancelled") {
    return (
      <div className="flex items-center gap-2 rounded-xl bg-secondary/40 px-3.5 py-2 text-xs text-muted-foreground opacity-75 shadow-[inset_0_0_0_1px_var(--border)]">
        <Ban className="size-3.5 shrink-0" aria-hidden />
        <span>{t("chat:ask.cancelled")}</span>
      </div>
    );
  }

  if (state === "answered") {
    let summary = t("chat:ask.answeredFallback");
    let affirmative = true;
    if (ask.kind === "permission" && answer?.kind === "permission") {
      const opt = ask.options.find((o) => o.id === answer.optionId);
      const choice = opt?.name ?? answer.optionId;
      affirmative = opt ? isAllow(opt.kind) : true;
      summary = t(affirmative ? "chat:ask.answeredAllow" : "chat:ask.answeredReject", { choice });
    } else if (ask.kind === "form" && answer?.kind === "form") {
      if (answer.action !== "accept") {
        affirmative = false;
        summary = t("chat:ask.answeredDeclined");
      } else {
        const fields = describeForm(ask.schema);
        const text = summarizeFormAnswer(fields, answer.content, t("chat:ask.boolYes"), t("chat:ask.boolNo"));
        summary = text ? t("chat:ask.answeredForm", { summary: text }) : t("chat:ask.answeredFallback");
      }
    }
    return (
      <div className="flex items-center gap-2 rounded-xl bg-secondary/45 px-3.5 py-2 text-xs text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">
        {affirmative ? (
          <Check className="size-3.5 shrink-0 text-ok" aria-hidden />
        ) : (
          <X className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        )}
        <span className="truncate select-text">{summary}</span>
      </div>
    );
  }

  // pending 态：醒目、有明确主次与克制的强调色边
  const ToolIcon = ask.kind === "permission" && ask.toolKind ? toolIconOf(ask.toolKind) : ShieldAlert;

  return (
    <section
      aria-label={t(ask.kind === "permission" ? "chat:ask.permissionTitle" : "chat:ask.formTitle")}
      className="flex flex-col gap-3 rounded-2xl bg-card p-4 shadow-tile ring-1 ring-primary/50"
    >
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/14 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
          <i aria-hidden className="size-1.5 rounded-full bg-primary" />
          {t("chat:ask.waitingBadge")}
        </span>
      </div>

      {ask.kind === "permission" ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-secondary/85 text-foreground shadow-[inset_0_0_0_1px_var(--border)]">
              <ToolIcon className="size-4" aria-hidden />
            </span>
            <p className="m-0 min-w-0 flex-1 pt-0.5 text-[13.5px] leading-snug font-medium text-foreground select-text">
              {ask.title}
            </p>
          </div>

          {ask.input && ask.input !== ask.title ? (
            <pre className="m-0 max-h-40 overflow-auto rounded-lg bg-window/80 px-3 py-2 font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-all text-foreground/95 shadow-[inset_0_0_0_1px_var(--border)] select-text">
              <code>{ask.toolKind === "execute" ? `$ ${ask.input}` : ask.input}</code>
            </pre>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {ask.options.map((opt) => {
              const allow = isAllow(opt.kind);
              const isAlways = opt.kind === "allow_always";
              const isReject = !allow;
              return (
                <Button
                  key={opt.id}
                  size="sm"
                  variant={opt.kind === "allow_once" ? "default" : isAlways ? "secondary" : "outline"}
                  disabled={pending}
                  onClick={() => onAnswer(item.id, { kind: "permission", optionId: opt.id })}
                  className={cn(
                    isAlways && "border border-primary/35 text-foreground hover:bg-primary/14",
                    isReject && "text-muted-foreground hover:border-destructive/40 hover:text-destructive",
                  )}
                >
                  {opt.kind === "allow_always" ? (
                    <CheckCheck className="size-3.5" aria-hidden />
                  ) : allow ? (
                    <Check className="size-3.5" aria-hidden />
                  ) : (
                    <X className="size-3.5" aria-hidden />
                  )}
                  {opt.name}
                </Button>
              );
            })}
          </div>
        </div>
      ) : (
        <FormAskBody itemId={item.id} message={ask.message} schema={ask.schema} pending={pending} onAnswer={onAnswer} />
      )}
    </section>
  );
});
