import { BookOpen, FlaskConical, ScanSearch, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "../../i18n/use-t.ts";

/**
 * 空对话的建议（AI Elements 的 Suggestion）：不知道从哪开口时点一下，话放进输入框、光标在末尾，
 * 主人可以改完再发，不替主人直接发出去。
 */
const ITEMS = [
  { key: "chat:suggest.explain", icon: BookOpen },
  { key: "chat:suggest.review", icon: ScanSearch },
  { key: "chat:suggest.test", icon: FlaskConical },
  { key: "chat:suggest.simplify", icon: Sparkles },
] as const;

export function Suggestions({ onPick }: { onPick(text: string): void }) {
  const { t } = useT();
  return (
    <ul
      aria-label={t("chat:suggest.title")}
      className="m-0 mx-auto flex max-w-[560px] list-none flex-wrap justify-center gap-2 p-0"
    >
      {ITEMS.map(({ key, icon: Icon }, i) => (
        <li
          key={key}
          // 一颗接一颗浮出来，只动 opacity / transform
          className="animate-[enter-fade_var(--dur-3)_var(--ease-out-soft)_backwards]"
          style={{ animationDelay: `${120 + i * 40}ms` }}
        >
          <Button
            variant="outline"
            size="sm"
            data-chat-suggestion=""
            onClick={() => onPick(t(key))}
            className="dm-press dm-touch-target h-8 rounded-full border-border/70 bg-card/60 px-3 text-body font-normal text-muted-foreground shadow-none hover:bg-secondary hover:text-foreground"
          >
            <Icon aria-hidden className="size-3.5 opacity-70" />
            {t(key)}
          </Button>
        </li>
      ))}
    </ul>
  );
}
