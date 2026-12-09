import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { PluginInfo } from "../../../../server/src/contract/plugins/info.ts";
import { getPetLinkage, updatePetLinkage } from "../../api/pet.ts";
import { useT } from "../../i18n/use-t.ts";
import { qk } from "../../lib/query-keys.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";

/**
 * 单个插件设置子菜单里的「灵动岛宠物联动」卡片（product.md 第 79 条，docs/adr-013）：
 * 凡声明了 permissions.pet: true 的插件自动出现；总开关管整套联动，下方逐项列出插件声明的联动事件开关。
 */
export function PluginPetSection({ plugin, globalPetOn }: { plugin: PluginInfo; globalPetOn: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const m = plugin.manifest;
  const id = m.id;
  const name = t(pluginTextKey.name(id));
  const defaults = Object.fromEntries(m.petEvents.map((e) => [e.id, e.default]));
  const { data } = useQuery({
    queryKey: qk.petLinkage(id),
    queryFn: () => getPetLinkage(id),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const prefs = data ?? { enabled: true, events: defaults };
  const mutate = useMutation({
    mutationFn: (patch: { enabled?: boolean; events?: Record<string, boolean> }) => updatePetLinkage(id, patch),
    onSuccess: (next) => {
      qc.setQueryData(qk.petLinkage(id), next);
    },
  });

  const setEnabled = (enabled: boolean) => {
    mutate.mutate({ enabled });
  };
  const setEvent = (eventId: string, on: boolean) => {
    mutate.mutate({ events: { [eventId]: on } });
  };

  return (
    <div className="flex flex-col gap-2.5 rounded-lg bg-secondary/45 px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--border)]">
      <div className="flex items-center gap-3">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/14 text-primary">
          <Sparkles className="size-3.5" aria-hidden />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <b className="text-xs font-semibold text-foreground">{t("plugins:pet.title")}</b>
          <small className="text-caption leading-snug text-muted-foreground">{t("plugins:pet.note", { name })}</small>
        </div>
        <Switch
          aria-label={t("plugins:pet.toggle", { name })}
          checked={prefs.enabled}
          disabled={mutate.isPending}
          onCheckedChange={setEnabled}
        />
      </div>
      {!globalPetOn ? (
        <p className="m-0 rounded-md bg-warn/12 px-2.5 py-1.5 text-caption text-warn">{t("plugins:pet.globalOff")}</p>
      ) : null}
      {m.petEvents.length > 0 ? (
        <div
          className={cn(
            "flex flex-col divide-y divide-border/70 border-t border-border/70 pt-1 transition-opacity duration-(--dur-1)",
            !prefs.enabled && "opacity-50",
          )}
        >
          {m.petEvents.map((ev) => {
            const on = prefs.events[ev.id] ?? ev.default;
            return (
              <div key={ev.id} className="flex items-center gap-3 py-2 first:pt-1.5 last:pb-0.5">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-xs font-medium text-foreground">{ev.label}</span>
                  {ev.description ? (
                    <small className="text-caption leading-snug text-muted-foreground">{ev.description}</small>
                  ) : null}
                </div>
                <Switch
                  size="sm"
                  aria-label={t("plugins:pet.eventToggle", { label: ev.label })}
                  checked={on}
                  disabled={!prefs.enabled || mutate.isPending}
                  onCheckedChange={(checked) => setEvent(ev.id, checked)}
                />
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
