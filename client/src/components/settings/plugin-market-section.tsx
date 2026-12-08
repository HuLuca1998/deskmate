import { ArrowRight, Check, Download, ExternalLink, LoaderCircle, Store } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { StagedPlugin } from "../../../../server/src/contract/plugins/info.ts";
import { usePluginActions, usePlugins } from "../../hooks/use-plugins.ts";
import { useT } from "../../i18n/use-t.ts";
import { pluginIcon } from "../../plugins/plugin-icons.ts";
import rawMarket from "../../plugins/plugin-market.json";
import { type MarketEntry, pickMarketText, readMarketRegistry } from "../../plugins/plugin-market.ts";
import { StagedCard } from "./plugin-staged.tsx";
import { pluginSectionId } from "./plugins-section.tsx";
import { MARKET_TAB, type SettingsEnv, type SettingsSection } from "./sections.ts";

/**
 * 插件市场（product.md 第 75 条）：
 * 清单来自随 App 发布的 plugin-market.json；每个插件可点击跳转 GitHub 仓库或一键检查并安装，
 * 已安装的插件提供直接跳转其独立设置子菜单的入口。
 */
const MARKET_ENTRIES = readMarketRegistry(rawMarket);

function MarketCard({
  entry,
  installed,
  onOpenInstalled,
}: {
  entry: MarketEntry;
  installed: boolean;
  onOpenInstalled(): void;
}) {
  const { t, locale } = useT();
  const actions = usePluginActions();
  const [staged, setStaged] = useState<StagedPlugin | undefined>(undefined);
  const [checking, setChecking] = useState(false);

  const Icon = pluginIcon(entry.icon);
  const name = pickMarketText(entry.name, locale);
  const summary = pickMarketText(entry.summary, locale);

  const startInstall = async () => {
    if (checking) return;
    setChecking(true);
    setStaged(undefined);
    try {
      const got = await actions.inspect.run(entry.repo, entry.ref);
      if (got) setStaged(got);
    } finally {
      setChecking(false);
    }
  };

  const approve = async () => {
    if (!staged) return;
    const list = await actions.install.run(staged.token);
    if (!list) return;
    toast.success(t("plugins:install.done", { name: staged.manifest.name }));
    setStaged(undefined);
  };

  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-card/75 p-4 shadow-[inset_0_0_0_1px_var(--border)]">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_22%,transparent)]">
          <Icon className="size-5" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <b className="text-[14px] font-semibold text-foreground">{name}</b>
            <span className="font-mono text-[11px] text-muted-foreground">@{entry.author}</span>
            {installed ? (
              <Badge variant="secondary" className="gap-1 text-ok">
                <Check className="size-3" />
                {t("plugins:market.installed")}
              </Badge>
            ) : null}
          </div>
          <p className="m-0 text-xs leading-relaxed text-muted-foreground">{summary}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {entry.tags.map((tag) => (
              <span
                key={tag}
                className="rounded-full bg-secondary px-2 py-0.5 font-mono text-[10px] text-muted-foreground"
              >
                {tag}
              </span>
            ))}
            <a
              href={entry.repo}
              target="_blank"
              rel="noreferrer"
              className="ml-auto inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
              title={t("plugins:market.openRepo", { name })}
            >
              <span>GitHub</span>
              <ExternalLink className="size-3" />
            </a>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            title={t("plugins:market.openRepo", { name })}
            aria-label={t("plugins:market.openRepo", { name })}
            onClick={() => window.open(entry.repo, "_blank", "noopener,noreferrer")}
          >
            <ExternalLink className="size-4" />
          </Button>
          {installed ? (
            <Button
              variant="secondary"
              size="icon-sm"
              title={t("plugins:installed.open", { name })}
              aria-label={t("plugins:installed.open", { name })}
              onClick={onOpenInstalled}
            >
              <ArrowRight className="size-4" />
            </Button>
          ) : (
            <Button
              variant="default"
              size="icon-sm"
              disabled={checking}
              title={t("plugins:market.install", { name })}
              aria-label={t("plugins:market.install", { name })}
              onClick={() => void startInstall()}
            >
              {checking ? (
                <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
              ) : (
                <Download className="size-4" />
              )}
            </Button>
          )}
        </div>
      </div>
      {staged ? (
        <StagedCard
          staged={staged}
          pending={actions.install.pending}
          onApprove={() => void approve()}
          onDecline={() => setStaged(undefined)}
        />
      ) : null}
    </div>
  );
}

function PluginMarketPanel({ env }: { env: SettingsEnv }) {
  const { t } = useT();
  const { plugins } = usePlugins();
  const installedIds = useMemo(() => new Set(plugins.map((p) => p.manifest.id)), [plugins]);
  if (MARKET_ENTRIES.length === 0) {
    return <p className="m-0 py-8 text-center text-xs text-muted-foreground">{t("plugins:market.empty")}</p>;
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-xs leading-relaxed text-muted-foreground">{t("plugins:market.note")}</p>
      {MARKET_ENTRIES.map((entry) => (
        <MarketCard
          key={entry.id}
          entry={entry}
          installed={installedIds.has(entry.id)}
          onOpenInstalled={() => env.openTab?.(pluginSectionId(entry.id))}
        />
      ))}
    </div>
  );
}

export const PLUGIN_MARKET_SECTION: SettingsSection = {
  id: MARKET_TAB,
  title: "plugins:market.section",
  icon: <Store />,
  badge:
    MARKET_ENTRIES.length > 0 ? (
      <span className="ml-auto rounded-full bg-secondary px-1.5 py-0.5 font-mono text-[10px] leading-none text-muted-foreground tabular-nums">
        {MARKET_ENTRIES.length}
      </span>
    ) : undefined,
  items: [
    {
      id: "plugin.market",
      name: "plugins:market.section",
      note: "plugins:market.note",
      bare: true,
      control: (env) => <PluginMarketPanel env={env} />,
    },
  ],
};
