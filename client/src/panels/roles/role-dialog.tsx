import { Check, LoaderCircle, Plus, RefreshCw, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { type AgentSettings, modelOptionOf, windowOf } from "../../../../server/src/contract/chat/agents.ts";
import { COMPACT_KEY, compactChoices, readCompactAt } from "../../../../server/src/contract/chat/compact.ts";
import type { Role } from "../../../../server/src/contract/chat/roles.ts";
import { AGENT_IDS, type AgentId, type ConfigOption } from "../../../../server/src/contract/chat/views.ts";
import type { RoleDraft } from "../../api/dispatch.ts";
import { AgentIconById } from "../../components/agent-icon.tsx";
import { AgentOptionPicker } from "../../components/settings/agent/agent-option-picker.tsx";
import {
  otherCatalogOptions,
  thoughtOptionId,
  thoughtStateForDefaults,
} from "../../components/settings/agent/agent-view.ts";
import { ConfirmDialog } from "../../components/shell/project-menu-dialogs.tsx";
import { Tip, TipButton } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { type ConfigWords, configWords, tokens } from "../chat/chat-panels.ts";
import { roleFormDirty, validateRoleDraft } from "./roles-view.ts";

/**
 * 新建 / 编辑子代理角色弹窗（adr-026 §3.9，product.md 第 129 条）：
 * 名称、代码、用哪家 agent、这家 agent 的配置项（从 useAgentSettings 的模型表取可选值）、使用场景列表、角色介绍。
 * 表单弹窗底部采用 ✕ / ✓ 图标按钮（06-ui §5.3）。
 */

interface RoleDialogProps {
  open: boolean;
  initial: Role | null;
  pending: boolean;
  /** 已有角色的代码：新建时撞了要当场说，不能存下去把那个角色盖掉 */
  taken: readonly string[];
  agentSettings: readonly AgentSettings[] | undefined;
  refreshingAgent: boolean;
  onRefreshCatalog(agent: AgentId): void;
  onClose(): void;
  onSave(draft: RoleDraft): Promise<boolean>;
}

/** 压缩线不是 agent 报的配置项，拼成一样的形状好用同一个下拉；拉没拉到模型表都能选 */
const COMPACT_OPTION: ConfigOption = {
  id: COMPACT_KEY,
  name: COMPACT_KEY,
  category: COMPACT_KEY,
  value: "",
  choices: [],
};

function ConfigField({
  label,
  option,
  value,
  words,
  disabled,
  onChange,
}: {
  label: string;
  option: ConfigOption;
  value: string | undefined;
  words: ConfigWords;
  disabled: boolean;
  onChange(next: string | null): void;
}) {
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
      <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
      <AgentOptionPicker option={option} value={value} words={words} disabled={disabled} onSelect={onChange} />
    </div>
  );
}

export function RoleDialog({
  open,
  initial,
  pending,
  taken,
  agentSettings,
  refreshingAgent,
  onRefreshCatalog,
  onClose,
  onSave,
}: RoleDialogProps) {
  const { t } = useT();
  const baseId = useId();
  const words = configWords(t);
  const editing = initial !== null;

  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [agent, setAgent] = useState<AgentId>("codex");
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [scenes, setScenes] = useState<string[]>([]);
  const [sceneInput, setSceneInput] = useState("");
  const [intro, setIntro] = useState("");
  /** 动过表单又要关：先问一句 */
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAsking(false);
    setName(initial?.name ?? "");
    setCode(initial?.code ?? "");
    setAgent(initial?.agent ?? "codex");
    setChosen(initial ? { ...initial.chosen } : {});
    setScenes(initial ? [...initial.scenes] : []);
    setSceneInput("");
    setIntro(initial?.intro ?? "");
  }, [open, initial]);

  const currentAgentInfo = agentSettings?.find((a) => a.id === agent);
  const catalog = currentAgentInfo?.catalog;
  const modelOpt = catalog ? modelOptionOf(catalog.options) : undefined;
  const thoughtId = catalog ? thoughtOptionId(catalog) : undefined;
  // 窗口按选着的模型算；换成窗口小的模型，原来选的值照样列着
  const window = catalog ? windowOf(catalog, catalog.options, chosen) : undefined;
  const compactOption: ConfigOption = {
    ...COMPACT_OPTION,
    choices: compactChoices(window, readCompactAt(chosen[COMPACT_KEY])).map((n) => ({
      value: String(n),
      name: String(n),
    })),
  };
  const thoughtState = catalog ? thoughtStateForDefaults(catalog, chosen) : undefined;
  const restOptions = catalog ? otherCatalogOptions(catalog) : [];

  const setOption = (optionId: string, value: string | null) => {
    setChosen((prev) => {
      const next = { ...prev };
      if (value === null) delete next[optionId];
      else next[optionId] = value;
      // 换模型时，若新模型不支持当前思考深度或档位不同，清掉旧思考深度避免脏值
      if (catalog && modelOpt && optionId === modelOpt.id && thoughtId && next[thoughtId] !== undefined) {
        const nextThought = thoughtStateForDefaults(catalog, next);
        if (nextThought.kind !== "supported" || !nextThought.option.choices.some((c) => c.value === next[thoughtId])) {
          delete next[thoughtId];
        }
      }
      return next;
    });
  };

  const switchAgent = (next: AgentId) => {
    if (next === agent) return;
    setAgent(next);
    // 不同 agent 的模型和配置项不互通，切 agent 时重置 chosen
    setChosen({});
  };

  const addScene = () => {
    const text = sceneInput.trim();
    if (!text) return;
    if (!scenes.includes(text) && scenes.length < 30) setScenes((prev) => [...prev, text]);
    setSceneInput("");
  };

  const check = validateRoleDraft(name, code, editing, taken);

  const submit = async () => {
    if (!check.ok || pending) return;
    const finalScenes = sceneInput.trim()
      ? [...scenes, sceneInput.trim()].filter((s, i, a) => a.indexOf(s) === i).slice(0, 30)
      : scenes;
    const draft: RoleDraft = {
      name: name.trim(),
      agent,
      chosen,
      scenes: finalScenes,
      intro: intro.trim(),
      ...(editing ? { code: initial.code } : { create: true as const, ...(code.trim() ? { code: code.trim() } : {}) }),
    };
    const saved = await onSave(draft);
    if (saved) onClose();
  };

  // 关之前：保存还在路上不让关（失败了表单要留着改）；动过的先问一句，没动过的直接关
  const requestClose = () => {
    if (pending) return;
    if (roleFormDirty({ name, code, agent, chosen, scenes, sceneInput, intro }, initial)) setAsking(true);
    else onClose();
  };

  const cancelLabel = t("dispatch:roles.cancel");
  const saveLabel = t("dispatch:roles.save");
  const refreshLabel = t("dispatch:roles.dialog.refreshCatalog");

  return (
    <Dialog open={open} onOpenChange={(v) => !v && requestClose()}>
      <DialogContent
        showCloseButton={false}
        data-role-dialog=""
        className="flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        <DialogHeader className="shrink-0 border-b border-border px-4 py-3.5">
          <DialogTitle>
            {t(editing ? "dispatch:roles.dialog.editTitle" : "dispatch:roles.dialog.createTitle")}
          </DialogTitle>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 py-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${baseId}-name`} className="text-xs font-medium text-foreground">
                {t("dispatch:roles.dialog.name")}
              </label>
              <Input
                id={`${baseId}-name`}
                autoFocus
                value={name}
                maxLength={100}
                data-role-name=""
                placeholder={t("dispatch:roles.dialog.namePlaceholder")}
                onChange={(e) => setName(e.currentTarget.value)}
                className="h-8 text-base select-text sm:text-xs"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${baseId}-code`} className="text-xs font-medium text-foreground">
                {t("dispatch:roles.dialog.code")}
              </label>
              <Input
                id={`${baseId}-code`}
                value={code}
                maxLength={40}
                disabled={editing}
                data-role-code=""
                placeholder={t("dispatch:roles.dialog.codePlaceholder")}
                onChange={(e) => setCode(e.currentTarget.value)}
                className="h-8 font-mono text-base select-text sm:text-xs"
              />
              {check.codeError ? (
                <span className="text-caption text-destructive">{t("dispatch:roles.dialog.codeInvalid")}</span>
              ) : check.codeTaken ? (
                <span className="text-caption text-destructive">{t("dispatch:roles.dialog.codeTaken")}</span>
              ) : (
                <span className="text-caption text-muted-foreground">{t("dispatch:roles.dialog.codeHint")}</span>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground">{t("dispatch:roles.dialog.agent")}</span>
            <div className="inline-flex h-8 w-fit items-center gap-0.5 rounded-lg bg-secondary/70 p-0.5 ring-1 ring-inset ring-border">
              {AGENT_IDS.map((id) => {
                const info = agentSettings?.find((a) => a.id === id);
                const selected = agent === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={selected}
                    data-role-agent={id}
                    onClick={() => switchAgent(id)}
                    className={cn(
                      "dm-press flex h-7 items-center gap-1.5 rounded-md px-3 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected
                        ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <AgentIconById id={id} className="size-3.5 shrink-0" />
                    <span>{info?.name ?? id}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-2 rounded-xl bg-secondary/25 p-3 ring-1 ring-inset ring-border">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">{t("dispatch:roles.dialog.config")}</span>
              <TipButton
                label={refreshLabel}
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={refreshingAgent || Boolean(currentAgentInfo?.refreshing)}
                onClick={() => onRefreshCatalog(agent)}
                className="rounded-sm text-muted-foreground"
              >
                <RefreshCw
                  className={cn((refreshingAgent || currentAgentInfo?.refreshing) && "animate-spin")}
                  aria-hidden
                />
              </TipButton>
            </div>
            {!catalog ? (
              <p className="m-0 text-caption leading-relaxed text-muted-foreground">
                {t("dispatch:roles.dialog.noCatalog")}
              </p>
            ) : (
              <div className="flex flex-col gap-2.5">
                {modelOpt ? (
                  <ConfigField
                    label={words.name(modelOpt)}
                    option={modelOpt}
                    value={chosen[modelOpt.id]}
                    words={words}
                    disabled={pending}
                    onChange={(v) => setOption(modelOpt.id, v)}
                  />
                ) : null}
                {thoughtState?.kind === "supported" ? (
                  <ConfigField
                    label={words.name(thoughtState.option)}
                    option={thoughtState.option}
                    value={chosen[thoughtState.option.id]}
                    words={words}
                    disabled={pending}
                    onChange={(v) => setOption(thoughtState.option.id, v)}
                  />
                ) : thoughtState?.kind === "unsupported" ? (
                  <p className="m-0 text-caption text-muted-foreground">
                    {t("dispatch:roles.dialog.thoughtUnsupported")}
                  </p>
                ) : thoughtState?.kind === "unknown" ? (
                  <p className="m-0 text-caption text-muted-foreground">{t("dispatch:roles.dialog.thoughtUnknown")}</p>
                ) : null}
                {restOptions.map((opt) => (
                  <ConfigField
                    key={opt.id}
                    label={words.name(opt)}
                    option={opt}
                    value={chosen[opt.id]}
                    words={words}
                    disabled={pending}
                    onChange={(v) => setOption(opt.id, v)}
                  />
                ))}
              </div>
            )}
            <div data-role-compact="">
              <ConfigField
                label={words.name(COMPACT_OPTION)}
                option={compactOption}
                value={chosen[COMPACT_KEY]}
                words={words}
                disabled={pending}
                onChange={(v) => setOption(COMPACT_KEY, v)}
              />
              {window ? (
                <p className="m-0 mt-1 text-right text-2xs text-muted-foreground tabular-nums">
                  {t("chat:compact.window", { n: tokens(window) })}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground">{t("dispatch:roles.dialog.scenes")}</span>
            <div className="flex items-center gap-1.5">
              <Input
                value={sceneInput}
                maxLength={300}
                data-role-scene-input=""
                placeholder={t("dispatch:roles.dialog.scenesPlaceholder")}
                onChange={(e) => setSceneInput(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    addScene();
                  }
                }}
                className="h-8 flex-1 text-base select-text sm:text-xs"
              />
              <TipButton
                label={t("dispatch:roles.dialog.addScene")}
                type="button"
                variant="secondary"
                size="icon"
                disabled={!sceneInput.trim()}
                onClick={addScene}
                className="shrink-0 rounded-lg"
              >
                <Plus />
              </TipButton>
            </div>
            {scenes.length > 0 ? (
              <ul className="m-0 mt-1 flex list-none flex-wrap gap-1.5 p-0">
                {scenes.map((scene) => (
                  <li
                    key={scene}
                    className="inline-flex max-w-full items-center gap-1 rounded-md bg-secondary px-2 py-1 text-caption text-foreground ring-1 ring-inset ring-border"
                  >
                    <span className="min-w-0 truncate">{scene}</span>
                    <Tip label={t("dispatch:roles.dialog.removeScene")}>
                      <button
                        type="button"
                        aria-label={t("dispatch:roles.dialog.removeScene")}
                        onClick={() => setScenes((prev) => prev.filter((s) => s !== scene))}
                        className="dm-press-icon grid size-4 shrink-0 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <X className="size-3" />
                      </button>
                    </Tip>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground">{t("dispatch:roles.dialog.intro")}</span>
            <textarea
              rows={4}
              value={intro}
              maxLength={4000}
              data-role-intro=""
              placeholder={t("dispatch:roles.dialog.introPlaceholder")}
              onChange={(e) => setIntro(e.currentTarget.value)}
              className="w-full resize-y rounded-lg border border-input bg-transparent px-2.5 py-2 text-base leading-relaxed text-foreground outline-none placeholder:text-placeholder focus-visible:ring-2 focus-visible:ring-ring select-text sm:text-xs"
            />
          </label>
        </div>

        <DialogFooter className="m-0 shrink-0 border-t border-border bg-muted/40 px-4 py-3">
          <TipButton
            label={cancelLabel}
            type="button"
            variant="secondary"
            size="icon"
            disabled={pending}
            onClick={requestClose}
            className="rounded-lg"
          >
            <X />
          </TipButton>
          <TipButton
            label={saveLabel}
            type="button"
            size="icon"
            data-role-save=""
            aria-busy={pending}
            disabled={!check.ok || pending}
            onClick={() => void submit()}
            className="rounded-lg"
          >
            {pending ? <LoaderCircle className="animate-spin" /> : <Check />}
          </TipButton>
        </DialogFooter>
      </DialogContent>
      <ConfirmDialog
        open={asking}
        pending={false}
        title={t("dispatch:roles.dialog.discardTitle")}
        note={t("dispatch:roles.dialog.discardNote")}
        confirm={t("dispatch:roles.dialog.discard")}
        onClose={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          onClose();
        }}
      />
    </Dialog>
  );
}
