import { Ban, Check, CheckCheck, Clock, ShieldQuestion, X } from "lucide-react";
import { memo, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { AskAnswer } from "../../../../server/src/contract/chat/events.ts";
import type { ChatItem } from "../../../../server/src/contract/chat/fold.ts";
import { describeForm, type FormField } from "../../../../server/src/contract/chat/form.ts";
import { useT } from "../../i18n/use-t.ts";
import { type Draft, draftValue, formAnswer, formSummary, permLabel, showsNote } from "./chat-panels.ts";
import { toolIcon } from "./tools.tsx";

/**
 * agent 要主人答的事（adr-017 §5）：等着的时候是一张醒目的卡（权限、决策、多选、填空可以一起来），
 * 答了、失效了、取消了收成一行。同意是强调色实心按钮，不同意是次要按钮（06-ui §5）。
 */

type AskItem = Extract<ChatItem, { kind: "ask" }>;
type Answer = (id: string, answer: AskAnswer) => void;

const CHOICE =
  "flex cursor-pointer items-start gap-2.5 rounded-lg px-3 py-2 ring-1 transition-[background-color,box-shadow,transform,translate,scale] duration-(--dur-1) focus-within:ring-2 focus-within:ring-ring active:scale-[0.99] has-disabled:pointer-events-none has-disabled:opacity-50";

function Field({
  f,
  draft,
  set,
  pending,
}: {
  f: FormField;
  draft: Draft;
  set(name: string, v: Draft[string]): void;
  pending: boolean;
}) {
  const { t } = useT();
  const v = draftValue(f, draft);
  const list = Array.isArray(v) ? v : [];
  const note = showsNote(f, draft);
  if (f.type === "boolean")
    return (
      <div className="flex items-center justify-between gap-3 text-[13px]">
        <span className="flex flex-col">
          {f.title}
          {f.description ? <span className="text-[12px] text-muted-foreground">{f.description}</span> : null}
        </span>
        <Switch checked={v === true} disabled={pending} aria-label={f.title} onCheckedChange={(c) => set(f.name, c)} />
      </div>
    );
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0">
      <legend className="mb-1.5 p-0 text-[13px] font-medium">
        {f.title}
        {f.max !== undefined && f.type === "multi" ? (
          <span className="ml-2 text-[11.5px] font-normal text-muted-foreground">
            {t("chat:ask.multiMax", { max: f.max })}
          </span>
        ) : null}
        {f.description && f.type !== "single" && f.type !== "multi" ? (
          <span className="block text-[12px] font-normal text-muted-foreground">{f.description}</span>
        ) : null}
      </legend>
      {f.options.map((o) => {
        const on = f.type === "multi" ? list.includes(o.value) : v === o.value;
        const full = f.type === "multi" && !on && f.max !== undefined && list.length >= f.max;
        return (
          <label
            key={o.value}
            className={cn(CHOICE, on ? "bg-primary/10 ring-primary/70" : "ring-border hover:bg-secondary/60")}
          >
            <input
              type={f.type === "multi" ? "checkbox" : "radio"}
              name={f.name}
              checked={on}
              disabled={pending || full}
              onChange={() =>
                set(
                  f.name,
                  f.type === "multi" ? (on ? list.filter((x) => x !== o.value) : [...list, o.value]) : o.value,
                )
              }
              className="mt-0.5 size-3.5 shrink-0 accent-(--primary)"
            />
            <span className="flex min-w-0 flex-col text-[13px]">
              {o.label}
              {o.description ? <span className="text-[12px] text-muted-foreground">{o.description}</span> : null}
            </span>
          </label>
        );
      })}
      {f.type === "text" || f.type === "number" ? (
        <Input
          type={f.secret ? "password" : f.type === "number" ? "number" : "text"}
          value={typeof v === "string" ? v : ""}
          disabled={pending}
          aria-label={f.title}
          onChange={(e) => set(f.name, e.currentTarget.value)}
        />
      ) : null}
      {note && f.other ? (
        <Input
          value={typeof draft[f.other] === "string" ? (draft[f.other] as string) : ""}
          disabled={pending}
          placeholder={t("chat:ask.note")}
          aria-label={t("chat:ask.note")}
          className="h-8 animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] text-[12.5px] motion-reduce:animate-none"
          onChange={(e) => f.other && set(f.other, e.currentTarget.value)}
        />
      ) : null}
    </fieldset>
  );
}

function Form({
  item,
  ask,
  pending,
  onAnswer,
}: {
  item: AskItem;
  ask: Extract<AskItem["ask"], { kind: "form" }>;
  pending: boolean;
  onAnswer: Answer;
}) {
  const { t } = useT();
  const fields = useMemo(() => describeForm(ask.schema), [ask.schema]);
  const [draft, setDraft] = useState<Draft>({});
  const content = formAnswer(fields, draft);
  const set = (name: string, v: Draft[string]) => setDraft((d) => ({ ...d, [name]: v }));
  const shown = fields.filter((f) => !f.noteFor);
  return (
    <>
      {/* 只有题目时，agent 的那句开场白往往是套话，弱化 */}
      {ask.message ? (
        <p className={cn("m-0 text-[13px] select-text", shown.length > 0 && "text-muted-foreground")}>{ask.message}</p>
      ) : null}
      {shown.map((f) => (
        <Field key={f.name} f={f} draft={draft} set={set} pending={pending} />
      ))}
      <div className="flex justify-end gap-1.5">
        <Button
          variant="outline"
          size="icon-sm"
          title={t("chat:ask.decline")}
          aria-label={t("chat:ask.decline")}
          disabled={pending}
          onClick={() => onAnswer(item.id, { kind: "form", action: "decline" })}
        >
          <X />
        </Button>
        <Button
          size="icon-sm"
          data-ask-submit
          title={t("chat:ask.submit")}
          aria-label={t("chat:ask.submit")}
          disabled={pending || !content}
          onClick={() => content && onAnswer(item.id, { kind: "form", action: "accept", content })}
        >
          <Check />
        </Button>
      </div>
    </>
  );
}

const ALLOW = new Set(["allow_once", "allow_always"]);

export const AskCard = memo(function AskCard({
  item,
  pending,
  onAnswer,
}: {
  item: AskItem;
  pending: boolean;
  onAnswer: Answer;
}) {
  const { t } = useT();
  const { ask, state, answer } = item;
  if (state !== "pending") {
    let text = t(`chat:ask.${state === "answered" ? "answered" : state}`);
    let yes = state === "answered";
    if (ask.kind === "permission" && answer?.kind === "permission") {
      const o = ask.options.find((x) => x.id === answer.optionId);
      yes = !o || ALLOW.has(o.kind);
      text = `${ask.title} · ${o ? permLabel(o, ask.options, t) : answer.optionId}`;
    } else if (ask.kind === "form" && answer?.kind === "form") {
      yes = answer.action === "accept";
      text = yes
        ? formSummary(describeForm(ask.schema), answer.content, {
            yes: t("chat:ask.yes"),
            no: t("chat:ask.no"),
            sep: t("chat:ask.sep"),
          }) || text
        : t("chat:ask.declined");
    }
    const Icon = state === "expired" ? Clock : state === "cancelled" ? Ban : yes ? Check : X;
    return (
      <div className="flex h-7 items-center gap-2 px-1.5 text-[12.5px] text-muted-foreground">
        <Icon className={cn("size-3.5 shrink-0", yes && state === "answered" && "text-ok")} aria-hidden />
        <span className="min-w-0 truncate select-text">{text}</span>
      </div>
    );
  }
  const Icon = ask.kind === "permission" && ask.toolKind ? toolIcon(ask.toolKind) : ShieldQuestion;
  return (
    <section
      data-ask-pending
      aria-label={t(ask.kind === "permission" ? "chat:ask.permission" : "chat:ask.form")}
      className="flex animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] flex-col gap-3 rounded-xl bg-card p-3.5 shadow-tile ring-1 ring-primary/45 motion-reduce:animate-none"
    >
      <div className="flex items-center gap-2 text-[12px] font-medium text-primary">
        <Icon className="size-3.5" aria-hidden />
        {t(ask.kind === "permission" ? "chat:ask.permission" : "chat:ask.form")}
      </div>
      {ask.kind === "permission" ? (
        <>
          <p className="m-0 text-[13.5px] font-medium select-text">{ask.title}</p>
          {ask.input && ask.input !== ask.title ? (
            <pre className="m-0 max-h-40 overflow-auto rounded-md bg-secondary/50 px-2.5 py-2 font-mono text-[12px] whitespace-pre-wrap break-all select-text">
              {ask.toolKind === "execute" ? `$ ${ask.input}` : ask.input}
            </pre>
          ) : null}
          <div className="flex flex-wrap gap-1.5">
            {ask.options.map((o) => (
              <Button
                key={o.id}
                size="sm"
                data-permission-kind={o.kind}
                // 按种类翻成主人的语言；agent 的原话（可能更具体）悬停看
                title={o.name}
                variant={o.kind === "allow_once" ? "default" : ALLOW.has(o.kind) ? "secondary" : "outline"}
                disabled={pending}
                onClick={() => onAnswer(item.id, { kind: "permission", optionId: o.id })}
              >
                {o.kind === "allow_always" ? <CheckCheck /> : ALLOW.has(o.kind) ? <Check /> : <X />}
                {permLabel(o, ask.options, t)}
              </Button>
            ))}
          </div>
        </>
      ) : (
        <Form item={item} ask={ask} pending={pending} onAnswer={onAnswer} />
      )}
    </section>
  );
});
