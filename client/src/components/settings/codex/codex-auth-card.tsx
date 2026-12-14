import {
  Check,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  Pencil,
  Plus,
  Terminal,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useCodex } from "../../../hooks/use-codex.ts";
import { useT } from "../../../i18n/use-t.ts";
import { Collapse } from "../../collapse.tsx";
import { ConfirmDialog } from "../../shell/project-menu-dialogs.tsx";
import { Tip } from "../../tooltip.tsx";
import { activeProviderOf, validateApiKeyInput } from "./codex-view.ts";

/**
 * Codex 身份与密钥卡（product.md 第 92 条）：
 * - auth.json 中的 OPENAI_API_KEY：只展示有无与末尾 4 位，更换时整串重填（不回显旧值），支持删除；
 * - 当前服务商带 authCommand 时明确提示不读取此密钥；
 * - 同时展示 ChatGPT 账号登录态与终端 shell 的 OPENAI_API_KEY 环境变量状态。
 */

export function CodexAuthCard() {
  const { t } = useT();
  const { codex, setApiKey } = useCodex();
  const [editing, setEditing] = useState(false);
  const [keyInput, setKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  if (!codex) {
    return <div className="h-[150px] rounded-xl bg-secondary/25" />;
  }

  const unreadable = codex.auth === "unreadable";
  const activeProvider = activeProviderOf(codex);
  const keyError = keyInput.length > 0 ? validateApiKeyInput(keyInput) : undefined;
  const canSaveKey = validateApiKeyInput(keyInput) === undefined && !setApiKey.pending;

  const openEditor = () => {
    setKeyInput("");
    setShowKey(false);
    setEditing(true);
  };

  const closeEditor = () => {
    setEditing(false);
    setKeyInput("");
    setShowKey(false);
  };

  const commitKey = async () => {
    if (!canSaveKey) return;
    const ok = await setApiKey.run(keyInput.trim());
    if (ok) {
      closeEditor();
      toast.success(t("settings:codex.auth.saved"));
    }
  };

  const removeKey = async () => {
    const ok = await setApiKey.run(null);
    if (ok) {
      setConfirmRemove(false);
      toast.success(t("settings:codex.auth.removed"));
    }
  };

  const editLabel = t(codex.apiKey.set ? "settings:codex.auth.edit" : "settings:codex.auth.add");
  const toggleVisibilityLabel = t(showKey ? "settings:codex.auth.hideKey" : "settings:codex.auth.showKey");

  return (
    <div className="flex flex-col gap-2">
      <section className="overflow-hidden rounded-xl bg-group shadow-[inset_0_0_0_1px_var(--group-ring)]">
        {activeProvider?.authCommand ? (
          <div
            role="status"
            className="flex items-center gap-2 border-b border-warn/25 bg-warn/10 px-4 py-2 text-caption text-warn"
          >
            <Terminal className="size-3.5 shrink-0" aria-hidden />
            <span>
              {t("settings:codex.auth.authCommandBanner", {
                name: activeProvider.name ?? activeProvider.id,
              })}
            </span>
          </div>
        ) : null}

        {unreadable ? (
          <div
            role="alert"
            className="flex items-center gap-2 border-b border-destructive/25 bg-destructive/10 px-4 py-2 text-caption text-destructive"
          >
            <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
            <span>{t("settings:codex.auth.unreadableBanner")}</span>
          </div>
        ) : null}

        {/* OPENAI_API_KEY 行 */}
        <div className="flex items-center gap-3 px-4 py-3">
          <span
            className={cn(
              "grid size-8 shrink-0 place-items-center rounded-lg",
              codex.apiKey.set
                ? "bg-ok/12 text-ok shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ok)_24%,transparent)]"
                : "bg-secondary/65 text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]",
            )}
          >
            <KeyRound className="size-4" aria-hidden />
          </span>

          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <b className="font-mono text-body font-semibold text-foreground">{t("settings:codex.auth.keyTitle")}</b>
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs leading-none font-medium",
                  codex.apiKey.set ? "bg-ok/12 text-ok" : "bg-secondary text-muted-foreground",
                )}
              >
                <i
                  aria-hidden
                  className={cn("size-1.5 rounded-full", codex.apiKey.set ? "bg-ok" : "bg-muted-foreground/50")}
                />
                <span>{t(codex.apiKey.set ? "settings:codex.auth.set" : "settings:codex.auth.unset")}</span>
              </span>
              {codex.apiKey.set && codex.apiKey.tail ? (
                <code className="rounded-md bg-secondary/80 px-1.5 py-0.5 font-mono text-caption leading-none text-foreground/90 shadow-[inset_0_0_0_1px_var(--border)]">
                  {`••••••••${codex.apiKey.tail}`}
                </code>
              ) : null}
            </div>
            <small className="text-xs leading-snug text-muted-foreground">
              {codex.apiKey.set
                ? codex.apiKey.tail
                  ? t("settings:codex.auth.inputHint")
                  : t("settings:codex.auth.shortHint")
                : t("settings:codex.auth.unsetHint")}
            </small>
          </div>

          {!editing ? (
            <div className="flex shrink-0 items-center gap-1">
              <Tip label={editLabel}>
                <Button
                  size="icon-xs"
                  variant="secondary"
                  aria-label={editLabel}
                  disabled={unreadable || setApiKey.pending}
                  onClick={openEditor}
                  className="dm-touch-target rounded-sm"
                >
                  {codex.apiKey.set ? <Pencil /> : <Plus />}
                </Button>
              </Tip>
              {codex.apiKey.set ? (
                <>
                  <span aria-hidden className="mx-0.5 h-3.5 w-px bg-border" />
                  <Tip label={t("settings:codex.auth.remove")}>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={t("settings:codex.auth.remove")}
                      disabled={unreadable || setApiKey.pending}
                      onClick={() => setConfirmRemove(true)}
                      className="dm-touch-target rounded-sm text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                    >
                      <Trash2 />
                    </Button>
                  </Tip>
                </>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* 更换 / 新增密钥抽屉：永远不回显旧值 */}
        <Collapse open={editing}>
          <div className="border-t border-border/60 bg-secondary/20 px-4 py-3">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Input
                  autoFocus
                  type={showKey ? "text" : "password"}
                  autoComplete="off"
                  spellCheck={false}
                  value={keyInput}
                  aria-label={t("settings:codex.auth.keyTitle")}
                  aria-invalid={Boolean(keyError === "invalid")}
                  placeholder={t("settings:codex.auth.inputPlaceholder")}
                  onChange={(e) => setKeyInput(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing && canSaveKey) {
                      e.preventDefault();
                      void commitKey();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      closeEditor();
                    }
                  }}
                  className="h-8 pr-8 font-mono text-xs select-text md:text-xs"
                />
                <Tip label={toggleVisibilityLabel}>
                  <button
                    type="button"
                    aria-label={toggleVisibilityLabel}
                    onClick={() => setShowKey((v) => !v)}
                    className="dm-press-icon dm-touch-target absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {showKey ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                  </button>
                </Tip>
              </div>
              <Tip label={t("settings:codex.auth.cancelKey")}>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t("settings:codex.auth.cancelKey")}
                  disabled={setApiKey.pending}
                  onClick={closeEditor}
                  className="dm-touch-target rounded-md"
                >
                  <X />
                </Button>
              </Tip>
              <Tip label={t("settings:codex.auth.saveKey")}>
                <Button
                  size="icon-sm"
                  aria-label={t("settings:codex.auth.saveKey")}
                  aria-busy={setApiKey.pending || undefined}
                  disabled={!canSaveKey}
                  onClick={() => void commitKey()}
                  className="dm-touch-target rounded-md"
                >
                  {setApiKey.pending ? <LoaderCircle className="animate-spin" /> : <Check />}
                </Button>
              </Tip>
            </div>
            {keyError === "invalid" ? (
              <p className="mt-1.5 mb-0 text-caption text-destructive">{t("settings:codex.auth.invalidKey")}</p>
            ) : null}
          </div>
        </Collapse>

        {/* ChatGPT 账号登录态 & 终端环境变量状态 */}
        <div className="grid gap-2 border-t border-border/60 bg-secondary/25 px-4 py-2.5 sm:grid-cols-2">
          <div className="flex items-start gap-2 text-xs">
            <i
              aria-hidden
              className={cn(
                "mt-1.5 size-1.5 shrink-0 rounded-full",
                codex.chatgpt ? "bg-ok" : "bg-muted-foreground/45",
              )}
            />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className={cn("font-medium", codex.chatgpt ? "text-foreground" : "text-muted-foreground")}>
                {t(codex.chatgpt ? "settings:codex.auth.chatgptOn" : "settings:codex.auth.chatgptOff")}
              </span>
              <span className="text-caption leading-snug text-muted-foreground">
                {t("settings:codex.auth.chatgptHint")}
              </span>
            </div>
          </div>

          <div className="flex items-start gap-2 text-xs">
            <i
              aria-hidden
              className={cn(
                "mt-1.5 size-1.5 shrink-0 rounded-full",
                codex.envApiKey ? "bg-warn" : "bg-muted-foreground/45",
              )}
            />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className={cn("font-medium", codex.envApiKey ? "text-foreground" : "text-muted-foreground")}>
                {t(codex.envApiKey ? "settings:codex.auth.envKeyOn" : "settings:codex.auth.envKeyOff")}
              </span>
              <span className="text-caption leading-snug text-muted-foreground">
                {t(codex.envApiKey ? "settings:codex.auth.envKeyOnHint" : "settings:codex.auth.envKeyOffHint")}
              </span>
            </div>
          </div>
        </div>
      </section>

      <ConfirmDialog
        open={confirmRemove}
        pending={setApiKey.pending}
        onClose={() => setConfirmRemove(false)}
        title={t("settings:codex.auth.removeTitle")}
        note={t("settings:codex.auth.removeNote")}
        confirm={t("settings:codex.auth.remove")}
        onConfirm={() => void removeKey()}
      />
    </div>
  );
}
