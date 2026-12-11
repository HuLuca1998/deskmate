import { Bot, LoaderCircle, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AgentSettings } from "../../../../server/src/contract/chat/agents.ts";
import type { Role, RoleStats } from "../../../../server/src/contract/chat/roles.ts";
import { AgentIconById } from "../../components/agent-icon.tsx";
import { ConfirmDialog } from "../../components/shell/project-menu-dialogs.tsx";
import { Tip } from "../../components/tooltip.tsx";
import { useAgentSettings } from "../../hooks/use-agent-settings.ts";
import { useRoles } from "../../hooks/use-dispatch.ts";
import { useT } from "../../i18n/use-t.ts";
import { configWords } from "../chat/chat-panels.ts";
import { RoleDialog } from "./role-dialog.tsx";
import { RolesCallsView } from "./roles-calls.tsx";
import { RolesConfigsView } from "./roles-configs.tsx";
import { formatChosenEntries, type RolesTab, scoreTone } from "./roles-view.ts";

/**
 * 「子代理」菜单面板（adr-026 §3.9，product.md 第 129 条）：
 * 角色列表与增删改、按「agent + 配置 + 任务类型」切开的统计、最近调用与主人另行打分。
 */

const SCORE_TONE = {
  ok: "bg-ok-soft text-ok ring-ok-border",
  warn: "bg-warn-soft text-warn ring-warn-border",
  destructive: "bg-destructive-soft text-destructive ring-destructive-border",
  muted: "bg-secondary text-muted-foreground ring-border",
} as const;

function RoleCard({
  role,
  stats,
  agentInfo,
  onEdit,
  onDelete,
}: {
  role: Role;
  stats: RoleStats | undefined;
  agentInfo: AgentSettings | undefined;
  onEdit(): void;
  onDelete(): void;
}) {
  const { t } = useT();
  const words = configWords(t);
  const chips = formatChosenEntries(role.chosen, agentInfo?.catalog, words);
  const calls = stats?.calls ?? 0;
  const avg = stats?.average;

  return (
    <article
      data-role-card={role.code}
      className="flex flex-col gap-3 rounded-xl bg-card p-4 shadow-tile ring-1 ring-inset ring-border"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h2 className="m-0 truncate text-title font-semibold text-foreground">{role.name}</h2>
            <span
              className={cn(
                "shrink-0 rounded-md px-1.5 py-0.5 text-2xs font-medium ring-1 ring-inset",
                role.by === "agent"
                  ? "bg-info-soft text-info ring-info-border"
                  : "bg-secondary text-muted-foreground ring-border",
              )}
            >
              {t(role.by === "agent" ? "dispatch:roles.byAgent" : "dispatch:roles.byOwner")}
            </span>
          </div>
          <span className="font-mono text-caption text-muted-foreground select-text">{role.code}</span>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <Tip label={t("dispatch:roles.edit")}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              data-role-edit={role.code}
              aria-label={t("dispatch:roles.edit")}
              onClick={onEdit}
              className="dm-touch-target rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
            >
              <Pencil />
            </Button>
          </Tip>
          <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
          <Tip label={t("dispatch:roles.delete")}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              data-role-delete={role.code}
              aria-label={t("dispatch:roles.delete")}
              onClick={onDelete}
              className="dm-touch-target rounded-md text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
            >
              <Trash2 />
            </Button>
          </Tip>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1.5 rounded-md bg-secondary px-2 py-0.5 text-caption font-medium text-foreground">
          <AgentIconById id={role.agent} className="size-3.5 shrink-0" />
          <span>{agentInfo?.name ?? role.agent}</span>
        </span>
        {chips.length > 0 ? (
          chips.map((c) => (
            <span
              key={c.key}
              className="inline-flex items-center gap-1 rounded-md bg-secondary/55 px-1.5 py-0.5 text-caption text-foreground ring-1 ring-inset ring-border"
            >
              <span className="text-muted-foreground">{c.label}</span>
              <span className="font-mono">{c.valueLabel}</span>
            </span>
          ))
        ) : (
          <span className="text-caption text-muted-foreground">{t("dispatch:roles.defaultConfig")}</span>
        )}
      </div>

      {role.scenes.length > 0 ? (
        <div className="flex flex-col gap-1">
          <span className="text-2xs font-medium tracking-wide text-muted-foreground uppercase">
            {t("dispatch:roles.scenes")}
          </span>
          <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
            {role.scenes.map((scene) => (
              <li
                key={scene}
                className="rounded-md bg-secondary/45 px-2 py-0.5 text-caption text-foreground/90 ring-1 ring-inset ring-border"
              >
                {scene}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {role.intro ? (
        <p className="m-0 line-clamp-3 text-xs leading-relaxed text-muted-foreground select-text">{role.intro}</p>
      ) : null}

      <div className="mt-auto flex items-center justify-between gap-2 border-t border-border/70 pt-2.5 text-xs tabular-nums">
        <span className="text-muted-foreground">{t("dispatch:roles.callsCount", { count: calls })}</span>
        <span
          className={cn(
            "inline-flex h-5 items-center rounded-md px-1.5 font-mono text-caption font-semibold ring-1 ring-inset",
            SCORE_TONE[scoreTone(avg)],
          )}
        >
          {avg !== undefined ? t("dispatch:roles.avgScore", { score: avg }) : t("dispatch:roles.unrated")}
        </span>
      </div>
    </article>
  );
}

export function RolesPanel() {
  const { t } = useT();
  const { view, loading, save, remove, rate } = useRoles();
  const agentSettings = useAgentSettings();
  const [tab, setTab] = useState<RolesTab>("roles");
  const [dialog, setDialog] = useState<{ open: boolean; role: Role | null }>({ open: false, role: null });
  const [deleting, setDeleting] = useState<{ role: Role; open: boolean }>();

  const roles = view?.roles ?? [];
  const configs = view?.configs ?? [];
  const calls = view?.calls ?? [];
  const stats = view?.stats ?? {};
  const counts: Record<RolesTab, number> = {
    roles: roles.length,
    configs: configs.length,
    calls: calls.length,
  };

  return (
    <div
      data-roles-panel=""
      className="h-full overflow-y-auto overscroll-contain bg-background text-foreground [background-image:var(--panel-glow)]"
    >
      <div className="mx-auto flex w-full max-w-[960px] flex-col gap-4 px-5 pt-6 pb-[max(5rem,var(--safe-bottom))]">
        <header className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3.5">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border">
              <Bot className="size-5" aria-hidden />
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <h1 className="m-0 text-display font-semibold tracking-tight">{t("dispatch:roles.title")}</h1>
              <p className="m-0 text-xs leading-relaxed text-muted-foreground">{t("dispatch:roles.subtitle")}</p>
            </div>
          </div>

          <Tip label={t("dispatch:roles.new")} side="bottom">
            <Button
              type="button"
              size="icon"
              data-roles-new=""
              aria-label={t("dispatch:roles.new")}
              onClick={() => setDialog({ open: true, role: null })}
              className="dm-touch-target shrink-0 rounded-lg"
            >
              <Plus />
            </Button>
          </Tip>
        </header>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            className="inline-flex h-7 items-center gap-0.5 rounded-md bg-secondary/75 p-0.5 ring-1 ring-inset ring-border"
          >
            {(["roles", "configs", "calls"] as const).map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                data-roles-tab={id}
                onClick={() => setTab(id)}
                className={cn(
                  "dm-press flex h-6 items-center gap-1.5 rounded-sm px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  tab === id
                    ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span>{t(`dispatch:roles.tabs.${id}`)}</span>
                <span
                  className={cn(
                    "text-caption tabular-nums",
                    tab === id ? "text-primary-text/80" : "text-muted-foreground",
                  )}
                >
                  {counts[id]}
                </span>
              </button>
            ))}
          </div>
        </div>

        {loading && !view ? (
          <div className="grid place-items-center py-16 text-muted-foreground">
            <LoaderCircle className="size-5 animate-spin" aria-hidden />
          </div>
        ) : tab === "roles" ? (
          roles.length === 0 ? (
            <p className="m-0 rounded-xl bg-secondary/25 px-4 py-12 text-center text-xs text-muted-foreground ring-1 ring-inset ring-border">
              {t("dispatch:roles.emptyRoles")}
            </p>
          ) : (
            <div data-roles-list="" className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {roles.map((role) => (
                <RoleCard
                  key={role.code}
                  role={role}
                  stats={stats[role.code]}
                  agentInfo={agentSettings.agents?.find((a) => a.id === role.agent)}
                  onEdit={() => setDialog({ open: true, role })}
                  onDelete={() => setDeleting({ role, open: true })}
                />
              ))}
            </div>
          )
        ) : tab === "configs" ? (
          <RolesConfigsView configs={configs} agentSettings={agentSettings.agents} />
        ) : (
          <RolesCallsView
            calls={calls}
            roles={roles}
            agentSettings={agentSettings.agents}
            ratingPending={rate.pending}
            onRate={async (id, score) => (await rate.run({ id, score })) !== undefined}
          />
        )}
      </div>

      <RoleDialog
        open={dialog.open}
        initial={dialog.role}
        pending={save.pending}
        agentSettings={agentSettings.agents}
        refreshingAgent={agentSettings.refresh.pending}
        onRefreshCatalog={(agent) => void agentSettings.refresh.run(agent)}
        onClose={() => setDialog((prev) => ({ ...prev, open: false }))}
        onSave={async (draft) => (await save.run(draft)) !== undefined}
      />

      {deleting ? (
        <ConfirmDialog
          open={deleting.open}
          pending={remove.pending}
          title={t("dispatch:roles.deleteTitle", { name: deleting.role.name })}
          note={t("dispatch:roles.deleteNote")}
          confirm={t("dispatch:roles.deleteConfirm")}
          onClose={() => setDeleting((prev) => prev && { ...prev, open: false })}
          onConfirm={async () => {
            const ok = await remove.run(deleting.role.code);
            if (ok !== undefined) setDeleting((prev) => prev && { ...prev, open: false });
          }}
        />
      ) : null}
    </div>
  );
}
