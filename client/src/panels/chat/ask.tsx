import { Ban, Check, Clock, ShieldQuestion, X } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { AskAnswer } from "../../../../server/src/contract/chat/events.ts";
import type { ChatItem } from "../../../../server/src/contract/chat/fold.ts";
import { describeForm, type FormField } from "../../../../server/src/contract/chat/form.ts";
import { Collapse } from "../../components/collapse.tsx";
import { useT } from "../../i18n/use-t.ts";
import {
  type Draft,
  draftValue,
  type FormProblem,
  formAnswer,
  formProblems,
  formSummary,
  permLabel,
  showsNote,
} from "./chat-panels.ts";
import { CodeView } from "./code-view.tsx";
import { toolIcon } from "./tools.tsx";

/**
 * 卡冒出来时先让它露出来，再把焦点交给它（找茬 C10）。
 * - 露出来：主人往上翻着、或者列表没在跟随时，卡会出现在输入框底下看不见，只剩一行「等你答复」——等主人拍板的卡一定要滚到眼前；
 * - 交焦点：主人没在打字（焦点在页面上、或在这个面板空着的输入框里）才接，正打着字不抢。这样回车就是「允许一次」/ 提交。
 *   面板没露着（被别的面板盖着的缓存面板）、焦点在别的面板里时不接：不然主人按空格、回车，批掉的是一张看不见的卡。
 */
function useTakeFocus(target: React.RefObject<HTMLElement | null>, when: boolean) {
  useEffect(() => {
    const el = target.current;
    if (!when || !el) return;
    // 这个面板没在画（offsetParent 为空）：什么都不做，等它露出来主人自己看
    if (el.offsetParent === null) return;
    el.scrollIntoView({ block: "nearest" });
    const panel = el.closest("[data-chat-panel]");
    const a = document.activeElement;
    const idle =
      !a ||
      a === document.body ||
      ((a instanceof HTMLTextAreaElement || a instanceof HTMLInputElement) &&
        a.value === "" &&
        a.closest("[data-composer]") !== null &&
        (panel === null || panel.contains(a)));
    if (idle) el.focus({ preventScroll: true });
  }, [when, target]);
}

/**
 * agent 要主人答的事（adr-017 §5）：等着的时候是一张醒目的卡（权限、决策、多选、填空可以一起来），
 * 答了、失效了、取消了收成一行。同意是强调色实心按钮，不同意是次要按钮（06-ui §5）。
 */

type AskItem = Extract<ChatItem, { kind: "ask" }>;
type Answer = (id: string, answer: AskAnswer) => void;

const CHOICE =
  "dm-press-row flex cursor-pointer items-start gap-2.5 rounded-lg px-3 py-2 ring-1 focus-within:ring-2 focus-within:ring-ring has-disabled:pointer-events-none has-disabled:opacity-50";

/** 一题交不了的原因写成一句（必填的只在提交钮旁边说，不在题目下面先红一片） */
function problemText(p: FormProblem, f: FormField, t: ReturnType<typeof useT>["t"]): string {
  if (p.kind === "required") return t("chat:ask.need");
  if (p.kind === "number") return t("chat:ask.notNumber");
  const unit = f.type === "multi" ? "Pick" : f.type === "number" ? "Value" : "Chars";
  return t(`chat:ask.${p.kind}${unit}`, { n: p.n ?? 0 });
}

function Field({
  f,
  draft,
  set,
  pending,
  problem,
}: {
  f: FormField;
  draft: Draft;
  set(name: string, v: Draft[string]): void;
  pending: boolean;
  problem?: FormProblem | undefined;
}) {
  const { t } = useT();
  const v = draftValue(f, draft);
  const list = Array.isArray(v) ? v : [];
  const note = showsNote(f, draft);
  if (f.type === "boolean")
    return (
      <div className="flex items-center justify-between gap-3 text-body">
        <span className="flex flex-col">
          {f.title}
          {f.description ? <span className="text-xs text-muted-foreground">{f.description}</span> : null}
        </span>
        <Switch checked={v === true} disabled={pending} aria-label={f.title} onCheckedChange={(c) => set(f.name, c)} />
      </div>
    );
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0">
      <legend className="mb-1.5 p-0 text-body font-medium">
        {f.title}
        {f.required ? (
          <span className="ml-1.5 text-caption font-normal text-muted-foreground">{t("chat:ask.required")}</span>
        ) : null}
        {f.max !== undefined && f.type === "multi" ? (
          <span className="ml-2 text-caption font-normal text-muted-foreground">
            {t("chat:ask.multiMax", { max: f.max })}
          </span>
        ) : null}
        {f.description && f.type !== "single" && f.type !== "multi" ? (
          <span className="block text-xs font-normal text-muted-foreground">{f.description}</span>
        ) : null}
      </legend>
      {f.options.map((o) => {
        const on = f.type === "multi" ? list.includes(o.value) : v === o.value;
        const full = f.type === "multi" && !on && f.max !== undefined && list.length >= f.max;
        return (
          <label
            key={o.value}
            className={cn(CHOICE, on ? "bg-primary-soft ring-primary-border" : "ring-border hover:bg-secondary/60")}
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
            <span className="flex min-w-0 flex-col text-body">
              {o.label}
              {o.description ? <span className="text-xs text-muted-foreground">{o.description}</span> : null}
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
      {f.other ? (
        <Collapse open={note}>
          <div className="p-0.5">
            <Input
              value={typeof draft[f.other] === "string" ? (draft[f.other] as string) : ""}
              disabled={pending}
              placeholder={t("chat:ask.note")}
              aria-label={t("chat:ask.note")}
              className="h-8 text-body"
              onChange={(e) => f.other && set(f.other, e.currentTarget.value)}
            />
          </div>
        </Collapse>
      ) : null}
      {problem ? (
        <span data-ask-problem className="text-caption text-destructive">
          {problemText(problem, f, t)}
        </span>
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
  const problems = formProblems(fields, draft);
  const set = (name: string, v: Draft[string]) => setDraft((d) => ({ ...d, [name]: v }));
  const shown = fields.filter((f) => !f.noteFor);
  const box = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLElement | null>(null);
  useEffect(() => {
    first.current = box.current?.querySelector<HTMLElement>("input, textarea, button") ?? null;
  }, []);
  useTakeFocus(first, !pending);
  const submit = () => content && onAnswer(item.id, { kind: "form", action: "accept", content });
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 只接住输入框里冒上来的回车（单行框回车 = 提交），本身不是控件
    <div
      ref={box}
      className="contents"
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.nativeEvent.isComposing || e.shiftKey) return;
        if (!(e.target instanceof HTMLInputElement) || e.target.type === "checkbox" || e.target.type === "radio")
          return;
        e.preventDefault();
        submit();
      }}
    >
      {/* 只有题目时，agent 的那句开场白往往是套话，弱化 */}
      {ask.message ? (
        <p className={cn("m-0 text-body select-text", shown.length > 0 && "text-muted-foreground")}>{ask.message}</p>
      ) : null}
      {shown.map((f) => (
        <Field
          key={f.name}
          f={f}
          draft={draft}
          set={set}
          pending={pending}
          // 填错的（超范围、不是数字）当场在题目下面说；没填的必填题只在提交钮旁边提一句
          problem={problems.find((p) => p.name === f.name && p.kind !== "required")}
        />
      ))}
      {/* 让主人拍板的按钮写字（06-ui §5）：跳过 / 提交 */}
      <div className="flex items-center justify-end gap-2">
        {problems[0] && !content ? (
          <span data-ask-missing role="status" className="mr-auto min-w-0 truncate text-caption text-muted-foreground">
            {t("chat:ask.missing", {
              name: problems[0].title,
              why: problemText(
                problems[0],
                fields.find((f) => f.name === problems[0]?.name) ?? (fields[0] as FormField),
                t,
              ),
            })}
          </span>
        ) : null}
        <Button
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => onAnswer(item.id, { kind: "form", action: "decline" })}
          className="rounded-lg"
        >
          {t("chat:ask.decline")}
        </Button>
        <Button size="sm" data-ask-submit disabled={pending || !content} onClick={submit} className="rounded-lg">
          <Check />
          {t("chat:ask.submit")}
        </Button>
      </div>
    </div>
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
      <div className="flex h-7 items-center gap-2 px-1.5 text-body text-muted-foreground">
        <Icon className={cn("size-3.5 shrink-0", yes && state === "answered" && "text-ok")} aria-hidden />
        <span className="min-w-0 truncate select-text">{text}</span>
      </div>
    );
  }
  return <PendingAsk item={item} pending={pending} onAnswer={onAnswer} />;
});

/** 拒绝在左、总是允许居中、允许一次在最右（主按钮，回车就是它） */
/**
 * 子对话里交给上级 agent 答的那张卡（adr-026 §3.5）：只读。以前画成主人能点的样子，点了只会报
 * 「这个请求已经不在等答复了」——它等的是上级，不是主人
 */
function RoutedAsk({ item }: { item: AskItem }) {
  const { t } = useT();
  const { ask } = item;
  const Icon = ask.kind === "permission" && ask.toolKind ? toolIcon(ask.toolKind) : ShieldQuestion;
  return (
    <section
      data-ask-routed
      aria-label={t("chat:ask.routed")}
      className="flex animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] flex-col gap-3 rounded-xl bg-card p-4 shadow-tile"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-medium">{t("chat:ask.routed")}</span>
          <p className="m-0 text-sm break-words text-muted-foreground select-text">
            {ask.kind === "permission" ? ask.title : t("chat:ask.routedForm")}
          </p>
        </div>
      </div>
      {ask.kind === "permission" && ask.input && ask.input !== ask.title ? (
        <CodeView
          code={ask.input}
          lang={ask.toolKind === "execute" ? "bash" : /^\s*[[{]/.test(ask.input) ? "json" : "text"}
          wrap
          contentClassName="max-h-40"
        />
      ) : null}
    </section>
  );
}

const RANK: Record<string, number> = { reject_always: 0, reject_once: 1, allow_always: 2, allow_once: 3 };

/**
 * 等着答的那张卡（照 AI Elements 的 Confirmation：细边框，一行「要你点头」+ 要做的事，按钮靠右写字）。
 * 命令用代码块，主人看得清要跑的是什么；按钮写字，后果明明白白（硬规矩 7）。
 */
function PendingAsk({ item, pending, onAnswer }: { item: AskItem; pending: boolean; onAnswer: Answer }) {
  const { t } = useT();
  const { ask } = item;
  const primary = useRef<HTMLButtonElement>(null);
  // 交给上级 agent 答的卡不抢焦点：主人答不了它
  useTakeFocus(primary, ask.kind === "permission" && !pending && !item.routed);
  if (item.routed) return <RoutedAsk item={item} />;
  const Icon = ask.kind === "permission" && ask.toolKind ? toolIcon(ask.toolKind) : ShieldQuestion;
  const label = t(ask.kind === "permission" ? "chat:ask.permission" : "chat:ask.form");
  const options =
    ask.kind === "permission" ? [...ask.options].sort((a, b) => (RANK[a.kind] ?? 1) - (RANK[b.kind] ?? 1)) : [];
  return (
    <section
      data-ask-pending
      aria-label={label}
      className="flex animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] flex-col gap-3 rounded-xl bg-card p-4 shadow-tile"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-medium">{label}</span>
          {ask.kind === "permission" ? (
            <p className="m-0 text-sm break-words text-muted-foreground select-text">{ask.title}</p>
          ) : null}
        </div>
      </div>
      {ask.kind === "permission" ? (
        <>
          {ask.input && ask.input !== ask.title ? (
            <CodeView
              code={ask.input}
              lang={ask.toolKind === "execute" ? "bash" : /^\s*[[{]/.test(ask.input) ? "json" : "text"}
              wrap
              contentClassName="max-h-40"
            />
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            {options.map((o) => {
              const text = permLabel(o, ask.options, t);
              const once = o.kind === "allow_once";
              return (
                // 不套提示气泡：焦点一落上来就弹出 agent 的英文原名，挡字又重复
                <Button
                  key={o.id}
                  ref={once ? primary : undefined}
                  size="sm"
                  data-permission-kind={o.kind}
                  variant={once ? "default" : ALLOW.has(o.kind) ? "secondary" : "outline"}
                  disabled={pending}
                  onClick={() => onAnswer(item.id, { kind: "permission", optionId: o.id })}
                >
                  {text}
                </Button>
              );
            })}
          </div>
        </>
      ) : (
        <Form item={item} ask={ask} pending={pending} onAnswer={onAnswer} />
      )}
    </section>
  );
}
