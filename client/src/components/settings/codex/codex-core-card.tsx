import { Check, LoaderCircle, Lock, RotateCcw, Terminal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { EFFORTS } from "../../../../../server/src/contract/codex.ts";
import { useCodex } from "../../../hooks/use-codex.ts";
import { useT } from "../../../i18n/use-t.ts";
import { Collapse } from "../../collapse.tsx";
import { Tip } from "../../tooltip.tsx";
import { ModelPickerMenu, ProviderPickerMenu } from "./codex-core-pickers.tsx";
import {
  activeProviderOf,
  buildCorePatch,
  type CoreDraft,
  type CoreField,
  coreDraftFrom,
  effortOptionsFor,
  isLocked,
  validateCoreDraft,
} from "./codex-view.ts";

/**
 * Codex 核心配置卡（product.md 第 92 条）：
 * 管理 config.toml 顶层的 model、model_reasoning_effort、model_provider、model_catalog_json。
 * 改动先留在草稿里，点保存一次性写入并生成一份 .bak，避免逐字落盘。
 */

const KNOWN_EFFORTS = new Set<string>(EFFORTS);
const CORE_FIELDS: readonly CoreField[] = ["model", "modelProvider", "reasoningEffort", "modelCatalogJson"];

function LockChip({ label }: { label: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-warn/14 px-2 py-0.5 text-2xs leading-none font-medium text-warn">
      <Lock className="size-2.5" aria-hidden />
      <span>{label}</span>
    </span>
  );
}

function ClearInputBtn({ label, onClick }: { label: string; onClick(): void }) {
  return (
    <Tip label={label}>
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        className="dm-press-icon dm-touch-target absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="size-3.5" />
      </button>
    </Tip>
  );
}

function effortPillClass(active: boolean): string {
  return cn(
    "dm-press dm-touch-target inline-flex h-7 items-center rounded-md px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
    active
      ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border hover:bg-primary-hover"
      : "bg-secondary/60 text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)] hover:bg-secondary hover:text-foreground",
  );
}

export function CodexCoreCard() {
  const { t } = useT();
  const { codex, save } = useCodex();
  const [draft, setDraft] = useState<CoreDraft>(() => coreDraftFrom(codex));
  const prevServer = useRef<CoreDraft | undefined>(undefined);

  // 远端配置更新（首次加载、外部改文件、切换服务商）时，只同步未被本地改动过的字段
  useEffect(() => {
    if (!codex) return;
    const next = coreDraftFrom(codex);
    const prev = prevServer.current;
    prevServer.current = next;
    if (!prev) {
      setDraft(next);
      return;
    }
    setDraft((cur) => {
      const merged: CoreDraft = { ...cur };
      for (const f of CORE_FIELDS) {
        if (cur[f] === prev[f] || cur[f].trim() === next[f]) merged[f] = next[f];
      }
      return merged;
    });
  }, [codex]);

  if (!codex) return <div className="h-[230px] rounded-xl bg-secondary/25" />;

  const unreadable = codex.config === "unreadable";
  const errors = validateCoreDraft(codex, draft);
  const hasError = Object.keys(errors).length > 0;
  const patch = buildCorePatch(codex, draft);
  const dirty = patch !== undefined;

  const modelLocked = unreadable || isLocked(codex, "model");
  const effortLocked = unreadable || isLocked(codex, "reasoningEffort");
  const providerLocked = unreadable || isLocked(codex, "modelProvider");
  const catalogLocked = unreadable || isLocked(codex, "modelCatalogJson");

  const currentModelInfo = codex.models.find((m) => m.slug === draft.model.trim());
  const effortMeta = effortOptionsFor(codex.models, draft.model, draft.reasoningEffort);
  const selectedProvider = activeProviderOf(codex, draft.modelProvider.trim() || undefined);

  const effortLabel = (level: string) =>
    KNOWN_EFFORTS.has(level) ? t(`settings:codex.core.effort.level.${level}`) : level;

  const commit = async () => {
    if (!patch || hasError || save.pending) return;
    const ok = await save.run(patch);
    if (ok) toast.success(t("settings:codex.core.saved"));
  };

  const onEnterSave = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing && dirty && !hasError) {
      event.preventDefault();
      void commit();
    }
  };

  return (
    <section className="overflow-hidden rounded-xl bg-group shadow-[inset_0_0_0_1px_var(--group-ring)]">
      <div className="divide-y divide-border/60">
        {/* 模型：既可从模型表挑，也能手填 */}
        <div className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-5">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <label htmlFor="codex-model" className="text-body font-medium text-foreground">
                {t("settings:codex.core.model.label")}
              </label>
              {isLocked(codex, "model") ? <LockChip label={t("settings:codex.core.locked")} /> : null}
            </div>
            <small className="text-xs leading-snug text-muted-foreground">
              {isLocked(codex, "model")
                ? t("settings:codex.core.lockedHint")
                : (currentModelInfo?.name ??
                  t(
                    codex.models.length === 0
                      ? "settings:codex.core.model.noCatalog"
                      : "settings:codex.core.model.placeholder",
                  ))}
            </small>
          </div>

          <div className="flex w-full shrink-0 flex-col gap-1 sm:w-[270px]">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Input
                  id="codex-model"
                  value={draft.model}
                  disabled={modelLocked}
                  aria-invalid={Boolean(errors.model)}
                  placeholder={t("settings:codex.core.model.placeholder")}
                  onKeyDown={onEnterSave}
                  onChange={(e) => setDraft((d) => ({ ...d, model: e.currentTarget.value }))}
                  className={cn("h-8 font-mono text-xs select-text md:text-xs", draft.model && !modelLocked && "pr-7")}
                />
                {draft.model && !modelLocked ? (
                  <ClearInputBtn
                    label={t("settings:codex.core.model.clear")}
                    onClick={() => setDraft((d) => ({ ...d, model: "" }))}
                  />
                ) : null}
              </div>

              {codex.models.length > 0 ? (
                <ModelPickerMenu
                  models={codex.models}
                  value={draft.model}
                  disabled={modelLocked}
                  onSelect={(model) => setDraft((d) => ({ ...d, model }))}
                />
              ) : null}
            </div>
            {errors.model ? (
              <span className="text-caption text-destructive">{t("settings:codex.core.invalid")}</span>
            ) : null}
          </div>
        </div>

        {/* 思考强度：按当前模型支持的档位排，附「默认」可清除配置 */}
        <div className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-5">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-body font-medium text-foreground">{t("settings:codex.core.effort.label")}</span>
              {isLocked(codex, "reasoningEffort") ? <LockChip label={t("settings:codex.core.locked")} /> : null}
            </div>
            <small className="text-xs leading-snug text-muted-foreground">
              {isLocked(codex, "reasoningEffort")
                ? t("settings:codex.core.lockedHint")
                : t(
                    effortMeta.fromModel
                      ? "settings:codex.core.effort.fromModel"
                      : "settings:codex.core.effort.fromDefault",
                  )}
            </small>
          </div>

          <fieldset
            aria-label={t("settings:codex.core.effort.label")}
            className="m-0 flex flex-wrap items-center gap-1.5 border-0 p-0 sm:justify-end"
          >
            <button
              type="button"
              aria-pressed={draft.reasoningEffort === ""}
              disabled={effortLocked}
              onClick={() => setDraft((d) => ({ ...d, reasoningEffort: "" }))}
              className={effortPillClass(draft.reasoningEffort === "")}
            >
              {effortMeta.defaultEffort
                ? t("settings:codex.core.effort.defaultWith", { effort: effortLabel(effortMeta.defaultEffort) })
                : t("settings:codex.core.effort.default")}
            </button>

            {effortMeta.options.map((level) => (
              <button
                key={level}
                type="button"
                aria-pressed={draft.reasoningEffort === level}
                disabled={effortLocked}
                onClick={() => setDraft((d) => ({ ...d, reasoningEffort: level }))}
                className={effortPillClass(draft.reasoningEffort === level)}
              >
                {effortLabel(level)}
              </button>
            ))}
          </fieldset>
        </div>

        {/* 服务商：从 providers 选或用默认 */}
        <div className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-5">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-body font-medium text-foreground">{t("settings:codex.core.provider.label")}</span>
              {isLocked(codex, "modelProvider") ? <LockChip label={t("settings:codex.core.locked")} /> : null}
              {selectedProvider?.authCommand ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-warn/12 px-1.5 py-0.5 text-2xs leading-none font-medium text-warn">
                  <Terminal className="size-2.5" aria-hidden />
                  <span>{t("settings:codex.providers.authCommandBadge")}</span>
                </span>
              ) : null}
            </div>
            {isLocked(codex, "modelProvider") ? (
              <small className="text-xs text-muted-foreground">{t("settings:codex.core.lockedHint")}</small>
            ) : selectedProvider?.baseUrl ? (
              <small className="truncate font-mono text-caption text-muted-foreground">
                {selectedProvider.baseUrl}
              </small>
            ) : draft.modelProvider && !selectedProvider ? (
              <small className="text-xs text-warn">{t("settings:codex.core.provider.unknown")}</small>
            ) : null}
          </div>

          <ProviderPickerMenu
            providers={codex.providers}
            value={draft.modelProvider}
            selected={selectedProvider}
            disabled={providerLocked}
            onSelect={(modelProvider) => setDraft((d) => ({ ...d, modelProvider }))}
          />
        </div>

        {/* 模型表文件路径 */}
        <div className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-5">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <label htmlFor="codex-catalog" className="text-body font-medium text-foreground">
                {t("settings:codex.core.catalog.label")}
              </label>
              {isLocked(codex, "modelCatalogJson") ? <LockChip label={t("settings:codex.core.locked")} /> : null}
            </div>
            <small className="text-xs leading-snug text-muted-foreground">
              {isLocked(codex, "modelCatalogJson")
                ? t("settings:codex.core.lockedHint")
                : t("settings:codex.core.catalog.placeholder")}
            </small>
          </div>

          <div className="flex w-full shrink-0 flex-col gap-1 sm:w-[270px]">
            <div className="relative">
              <Input
                id="codex-catalog"
                value={draft.modelCatalogJson}
                disabled={catalogLocked}
                aria-invalid={Boolean(errors.modelCatalogJson)}
                placeholder="catalog.json"
                onKeyDown={onEnterSave}
                onChange={(e) => setDraft((d) => ({ ...d, modelCatalogJson: e.currentTarget.value }))}
                className={cn(
                  "h-8 font-mono text-xs select-text md:text-xs",
                  draft.modelCatalogJson && !catalogLocked && "pr-7",
                )}
              />
              {draft.modelCatalogJson && !catalogLocked ? (
                <ClearInputBtn
                  label={t("settings:codex.core.catalog.clear")}
                  onClick={() => setDraft((d) => ({ ...d, modelCatalogJson: "" }))}
                />
              ) : null}
            </div>
            {errors.modelCatalogJson ? (
              <span className="text-caption text-destructive">{t("settings:codex.core.invalid")}</span>
            ) : null}
          </div>
        </div>
      </div>

      {/* 有未保存改动时平滑浮现的提交栏：一次写入只留一份 .bak */}
      <Collapse open={dirty}>
        <div className="flex items-center justify-between gap-3 border-t border-primary/25 bg-primary/[0.06] px-4 py-2">
          <span className="inline-flex items-center gap-2 text-xs font-medium text-primary">
            <i aria-hidden className="size-1.5 rounded-full bg-primary" />
            <span>{t("settings:codex.core.unsaved")}</span>
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <Tip label={t("settings:codex.core.revert")}>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t("settings:codex.core.revert")}
                disabled={save.pending}
                onClick={() => setDraft(coreDraftFrom(codex))}
                className="dm-touch-target rounded-md"
              >
                <RotateCcw />
              </Button>
            </Tip>
            <Tip label={t("settings:codex.core.save")}>
              <Button
                size="icon-sm"
                aria-label={t("settings:codex.core.save")}
                aria-busy={save.pending || undefined}
                disabled={save.pending || hasError}
                onClick={() => void commit()}
                className="dm-touch-target rounded-md"
              >
                {save.pending ? <LoaderCircle className="animate-spin" /> : <Check />}
              </Button>
            </Tip>
          </div>
        </div>
      </Collapse>
    </section>
  );
}
