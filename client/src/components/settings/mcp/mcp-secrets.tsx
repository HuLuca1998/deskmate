import { Check, Eye, EyeOff, KeyRound, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useT } from "../../../i18n/use-t.ts";
import { Tip } from "../../tooltip.tsx";

interface SecretItem {
  name: string;
  set: boolean;
}

interface McpSecretsSectionProps {
  secrets: readonly SecretItem[];
  pending: boolean;
  onSave(name: string, value: string): Promise<boolean>;
}

/** 单个密钥行：打码输入、可选明文预览、按回车或点勾提交，成功清空草稿 */
function SecretRow({
  secret,
  pending,
  onSave,
}: {
  secret: SecretItem;
  pending: boolean;
  onSave(name: string, value: string): Promise<boolean>;
}) {
  const { t } = useT();
  const [draft, setDraft] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!draft || pending || saving) return;
    setSaving(true);
    try {
      const ok = await onSave(secret.name, draft);
      if (ok) {
        setDraft("");
        setRevealed(false);
        toast.success(t("mcp:secrets.saved", { name: secret.name }));
      }
    } finally {
      setSaving(false);
    }
  };

  const revealLabel = t(revealed ? "mcp:secrets.hide" : "mcp:secrets.show");
  const saveLabel = t("mcp:secrets.save", { name: secret.name });

  return (
    <form
      className="flex flex-wrap items-center gap-2 px-3 py-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="flex min-w-32 flex-1 items-center gap-1.5">
        <span className="truncate font-mono text-caption font-medium text-foreground select-text">{secret.name}</span>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-secondary/80 px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
          <i aria-hidden className={cn("size-1.5 rounded-full", secret.set ? "bg-ok" : "bg-warn")} />
          {t(secret.set ? "mcp:secrets.set" : "mcp:secrets.unset")}
        </span>
      </div>
      <div className="flex w-full items-center gap-1.5 sm:w-64">
        <div className="relative flex-1">
          <Input
            type={revealed ? "text" : "password"}
            value={draft}
            placeholder={t(secret.set ? "mcp:secrets.placeholderSet" : "mcp:secrets.placeholderUnset")}
            aria-label={secret.name}
            autoComplete="off"
            spellCheck={false}
            className="h-7 pr-7 font-mono text-caption select-text md:text-caption"
            onChange={(event) => setDraft(event.currentTarget.value)}
          />
          <Tip label={revealLabel}>
            <button
              type="button"
              aria-label={revealLabel}
              onClick={() => setRevealed((v) => !v)}
              className="dm-press-icon dm-touch-target absolute top-1/2 right-0.5 grid size-6 -translate-y-1/2 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
            </button>
          </Tip>
        </div>
        <Tip label={saveLabel}>
          <Button
            type="submit"
            variant={draft ? "default" : "secondary"}
            size="icon-xs"
            aria-label={saveLabel}
            aria-busy={saving || undefined}
            disabled={!draft || pending || saving}
            className="dm-touch-target rounded-sm"
          >
            {saving ? <LoaderCircle className="animate-spin" /> : <Check />}
          </Button>
        </Tip>
      </div>
    </form>
  );
}

/** 服务的密钥填写区：只知道填没填，提交后直接交主进程加密保存 */
export function McpSecretsSection({ secrets, pending, onSave }: McpSecretsSectionProps) {
  const { t } = useT();
  if (secrets.length === 0) return null;
  const missing = secrets.filter((s) => !s.set).length;

  return (
    <section className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5 px-0.5">
        <KeyRound className="size-3 text-muted-foreground" aria-hidden />
        <h4 className="text-caption font-semibold tracking-wider text-muted-foreground">{t("mcp:secrets.title")}</h4>
        {missing > 0 ? (
          <span className="rounded-full bg-warn/14 px-1.5 py-0.5 text-2xs font-medium text-warn">
            {t("mcp:server.missingSecrets", { count: missing })}
          </span>
        ) : null}
      </div>
      <div className="divide-y divide-border/70 overflow-hidden rounded-lg bg-group shadow-[inset_0_0_0_1px_var(--group-ring)]">
        {secrets.map((secret) => (
          <SecretRow key={secret.name} secret={secret} pending={pending} onSave={onSave} />
        ))}
      </div>
    </section>
  );
}
