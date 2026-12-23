import { FoldVertical } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { compactChoices } from "../../../../server/src/contract/chat/compact.ts";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { percent, tokens } from "./chat-panels.ts";

/** 单选里「自动」那一项的值：压缩线都是数字，不会撞上 */
const AUTO = "auto";

/**
 * 上下文用量（AI Elements 的 Context）：一根短条 + 百分比。悬停看数，点开是一张菜单：用了多少、还剩多少，
 * 用到多少就压缩（product.md 第 153 条），和「现在就压缩」。不做成悬停就打开：菜单会抢走输入框的焦点，正打着字鼠标路过就断了。
 * 原来的小圆环在 10% 时像一个在转的加载圈（找茬 C28），换成横条。
 */
export function ContextMeter({
  used,
  size,
  label,
  compactAt,
  canCompact,
  onCompactAt,
  onCompact,
}: {
  used: number;
  size: number;
  label: string;
  /** 主人定的压缩线；没定是 agent 自己决定 */
  compactAt: number | undefined;
  /** 眼下能不能马上压缩：这一轮跑着时不能 */
  canCompact: boolean;
  onCompactAt(line: number | null): void;
  onCompact(): void;
}) {
  const { t } = useT();
  const pct = percent(used, size);
  const tone = pct >= 90 ? "text-destructive" : pct >= 75 ? "text-warn" : "text-muted-foreground";
  return (
    <DropdownMenu>
      <Tip label={label}>
        <DropdownMenuTrigger
          data-composer-usage=""
          aria-label={label}
          className={cn(
            "flex h-7 shrink-0 cursor-default items-center gap-1.5 rounded-full px-2 text-caption tabular-nums outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring data-[popup-open]:bg-secondary",
            tone,
          )}
        >
          <span className="relative h-1 w-5 overflow-hidden rounded-full bg-current/20" aria-hidden>
            <span
              className="absolute inset-y-0 left-0 rounded-full bg-current"
              style={{ width: `${Math.max(4, pct)}%` }}
            />
          </span>
          {t("chat:composer.context", { percent: pct })}
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent side="top" align="end" sideOffset={8} data-context-menu="" className="w-72 rounded-xl p-1.5">
        <div className="flex flex-col gap-2 px-2 pt-1.5 pb-2">
          <div className="flex items-baseline justify-between gap-3 text-body">
            <span className="font-medium">{t("chat:composer.contextTitle")}</span>
            <span className="text-caption text-muted-foreground tabular-nums">
              {tokens(used)} / {tokens(size)}
            </span>
          </div>
          <Progress value={pct} aria-label={label} />
          <div className="flex justify-between text-caption text-muted-foreground tabular-nums">
            <span>{pct}%</span>
            <span>{t("chat:composer.contextLeft", { left: tokens(Math.max(0, size - used)) })}</span>
          </div>
          {pct >= 75 ? (
            <p className="m-0 text-caption leading-snug text-warn">{t("chat:composer.contextFull")}</p>
          ) : null}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t("chat:compact.title")}</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={compactAt === undefined ? AUTO : String(compactAt)}
            onValueChange={(v) => onCompactAt(v === AUTO ? null : Number(v))}
          >
            <DropdownMenuRadioItem value={AUTO} data-compact-at={AUTO} className="rounded-lg text-body">
              {t("chat:compact.auto")}
            </DropdownMenuRadioItem>
            {compactChoices(size, compactAt).map((n) => (
              <DropdownMenuRadioItem key={n} value={String(n)} data-compact-at={n} className="rounded-lg text-body">
                <span className="tabular-nums">{t("chat:compact.at", { n: tokens(n) })}</span>
                {n <= used ? (
                  <span className="text-caption text-muted-foreground">{t("chat:compact.soon")}</span>
                ) : null}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          data-compact-now=""
          disabled={!canCompact}
          onClick={onCompact}
          className="rounded-lg py-1.5 text-body"
        >
          <FoldVertical aria-hidden />
          {t("chat:compact.now")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
