import { ArrowUpCircle, Check, CircleDashed, ExternalLink, LogIn, SquareTerminal, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ToolCopy, ToolId, ToolView } from "../../../../../server/src/contract/environment.ts";
import { useEnvironment } from "../../../hooks/use-environment.ts";
import { useT } from "../../../i18n/use-t.ts";
import { ConfirmDialog } from "../../shell/project-menu-dialogs.tsx";
import { envStore, useEnvStore } from "./env-store.ts";
import { busy, homeOf, installable, sourceLabel, tilde } from "./env-view.ts";

/**
 * 「环境」里的一项（product.md 第 91 条）：名字、谁要它、现在的状态；
 * 下面列出找到的每一份（来源、路径、版本、新版），装了多份时可以选用哪一份。
 */

function IconBtn(props: {
  icon: React.ReactNode;
  label: string;
  onClick(): void;
  disabled?: boolean;
  tone?: "primary";
}) {
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      title={props.label}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
      className={cn("shrink-0", props.tone === "primary" && "text-primary hover:text-primary")}
    >
      {props.icon}
    </Button>
  );
}

/** 一个圆点：装着（绿）、有新版（强调色）、缺（空心虚线） */
function StatusMark({ tool }: { tool: ToolView }) {
  const { t } = useT();
  if (tool.copies.length === 0)
    return (
      <CircleDashed className="size-4 shrink-0 text-muted-foreground/60" aria-label={t("settings:env.state.missing")} />
    );
  const update = tool.copies.some((c) => c.latest && c.updatable);
  return (
    <span
      className={cn(
        "grid size-4 shrink-0 place-items-center rounded-full",
        update ? "bg-primary/15 text-primary" : "bg-ok/15 text-ok",
      )}
      role="img"
      aria-label={t(update ? "settings:env.state.update" : "settings:env.state.ok")}
    >
      {update ? <ArrowUpCircle className="size-3" /> : <Check className="size-3" />}
    </span>
  );
}

/** 右边：缺的时候怎么补；装着的时候显示在用那份的版本，要登录的显示登没登 */
function Actions({ tool }: { tool: ToolView }) {
  const { t } = useT();
  const { terminal } = useEnvironment();
  const { selected } = useEnvStore();
  const env = useEnvironment().env;
  const name = t(`settings:env.tool.${tool.id}.name`);
  if (tool.copies.length === 0) {
    if (busy(env, tool.id))
      return <span className="text-[12px] text-muted-foreground">{t("settings:env.state.installing")}</span>;
    if (installable(tool)) {
      const on = selected.has(tool.id);
      const label = t(on ? "settings:env.unpick" : "settings:env.pick", { name });
      return (
        <label
          title={label}
          className="grid size-5 shrink-0 cursor-pointer place-items-center transition-transform duration-(--dur-1) active:scale-[0.92]"
        >
          <input
            type="checkbox"
            className="peer sr-only"
            checked={on}
            aria-label={label}
            onChange={() => envStore.toggle(tool.id)}
          />
          <span
            aria-hidden
            className={cn(
              "grid size-5 place-items-center rounded-md ring-1 transition-colors duration-(--dur-1) peer-focus-visible:ring-2 peer-focus-visible:ring-ring",
              on ? "bg-primary text-primary-foreground ring-primary" : "ring-border hover:ring-muted-foreground/50",
            )}
          >
            <Check className={cn("size-3.5 transition-opacity duration-(--dur-1)", on ? "opacity-100" : "opacity-0")} />
          </span>
        </label>
      );
    }
    if (tool.terminal)
      return (
        <IconBtn
          icon={<SquareTerminal />}
          label={t("settings:env.inTerminal", { name })}
          onClick={() => void terminal.run(tool.id, "install")}
        />
      );
    return (
      <IconBtn
        icon={<ExternalLink />}
        label={t("settings:env.openLink", { name })}
        onClick={() => tool.link && window.open(tool.link, "_blank", "noopener")}
      />
    );
  }
  const active = tool.copies.find((c) => c.real === tool.active);
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {tool.login ? (
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-[11px]",
            tool.login === "in" ? "bg-ok/12 text-ok" : "bg-warn/15 text-warn",
          )}
        >
          {t(`settings:env.login.${tool.login}`)}
        </span>
      ) : null}
      {tool.login === "out" ? (
        <IconBtn
          icon={<LogIn />}
          label={t("settings:env.login.go", { name })}
          onClick={() => void terminal.run(tool.id, "login")}
        />
      ) : null}
      {active?.version ? (
        <span className="font-mono text-[12px] text-muted-foreground tabular-nums">{active.version}</span>
      ) : null}
    </div>
  );
}

function CopyRow(props: { tool: ToolView; copy: ToolCopy; home: string | undefined; multi: boolean }) {
  const { t } = useT();
  const { choose, remove } = useEnvironment();
  const [confirm, setConfirm] = useState(false);
  const { tool, copy: c } = props;
  const using = c.real === tool.active;
  const picked = tool.pinned === c.real;
  const src = sourceLabel(c);
  const label = (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="flex items-center gap-1.5 text-[12px]">
        <span className="font-medium text-foreground">{t(src.key, src.params)}</span>
        {props.multi && using ? (
          <span className="rounded-full bg-primary/12 px-1.5 text-[10.5px] text-primary">
            {t("settings:env.using")}
          </span>
        ) : null}
        {c.onPath ? null : <span className="text-[11px] text-muted-foreground">{t("settings:env.offPath")}</span>}
      </span>
      <span className="truncate font-mono text-[11px] text-muted-foreground select-text" title={c.real}>
        {tilde(c.path, props.home)}
      </span>
    </span>
  );
  return (
    <li className="flex items-center gap-2 rounded-lg px-1.5 py-1 transition-colors duration-(--dur-1) hover:bg-muted/45">
      {props.multi ? (
        <label
          title={t("settings:env.pin")}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md text-left"
        >
          <input
            type="radio"
            name={`env-${tool.id}`}
            className="peer sr-only"
            checked={picked}
            onChange={() => void choose.run(tool.id, c.real)}
          />
          <Radio on={picked} />
          {label}
        </label>
      ) : (
        label
      )}
      <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground tabular-nums">{c.version ?? "?"}</span>
      {c.latest ? (
        <span className="shrink-0 font-mono text-[11.5px] text-primary tabular-nums">→ {c.latest}</span>
      ) : null}
      {c.latest && c.updatable ? (
        <IconBtn
          tone="primary"
          icon={<ArrowUpCircle />}
          label={t("settings:env.updateTo", { version: c.latest })}
          onClick={() => envStore.ask([{ tool: tool.id, action: "update", copy: c.real }])}
        />
      ) : null}
      {c.removable ? (
        <IconBtn icon={<Trash2 />} label={t("settings:env.remove")} onClick={() => setConfirm(true)} />
      ) : null}
      {c.removable ? (
        <ConfirmDialog
          open={confirm}
          pending={remove.pending}
          onClose={() => setConfirm(false)}
          title={t("settings:env.removeTitle", { name: t(`settings:env.tool.${tool.id}.name`) })}
          note={t("settings:env.removeNote")}
          confirm={t("settings:env.remove")}
          onConfirm={() => void remove.run(tool.id).then(() => setConfirm(false))}
        />
      ) : null}
    </li>
  );
}

function Radio({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-3.5 shrink-0 place-items-center rounded-full ring-1 transition-colors duration-(--dur-1) peer-focus-visible:ring-2 peer-focus-visible:ring-ring",
        on ? "ring-primary" : "ring-muted-foreground/45",
      )}
    >
      <span
        className={cn(
          "size-1.5 rounded-full bg-primary transition-[transform,translate,scale,opacity] duration-(--dur-1)",
          on ? "scale-100 opacity-100" : "scale-50 opacity-0",
        )}
      />
    </span>
  );
}

export function ToolCard({ id }: { id: ToolId }) {
  const { t } = useT();
  const { env, choose } = useEnvironment();
  const tool = env?.tools.find((x) => x.id === id);
  if (!tool) return <div className="h-[54px]" />;
  const multi = tool.copies.length > 1;
  const home = homeOf(tool.copies.map((c) => c.path));
  return (
    <div className="flex flex-col">
      <div className="flex min-h-[30px] items-center gap-3">
        <StatusMark tool={tool} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2">
            <b className="text-[13px] font-medium text-foreground">{t(`settings:env.tool.${id}.name`)}</b>
            <code className="font-mono text-[11px] text-muted-foreground">{tool.bin}</code>
          </span>
          <small className="text-xs leading-[1.45] text-muted-foreground">{t(`settings:env.tool.${id}.why`)}</small>
        </div>
        <Actions tool={tool} />
      </div>
      {tool.copies.length > 0 ? (
        <ul className="m-0 mt-2 ml-5.5 flex list-none flex-col gap-0.5 p-0">
          {multi ? (
            <li className="flex items-center rounded-lg px-1.5 py-1 transition-colors duration-(--dur-1) hover:bg-muted/45">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md text-left text-[12px]">
                <input
                  type="radio"
                  name={`env-${tool.id}`}
                  className="peer sr-only"
                  checked={!tool.pinned}
                  onChange={() => void choose.run(tool.id, null)}
                />
                <Radio on={!tool.pinned} />
                <span className="font-medium">{t("settings:env.auto")}</span>
                <span className="truncate text-[11px] text-muted-foreground">{t("settings:env.autoNote")}</span>
              </label>
            </li>
          ) : null}
          {tool.copies.map((c) => (
            <CopyRow key={c.real} tool={tool} copy={c} home={home} multi={multi} />
          ))}
          {tool.pinnedMissing ? (
            <li className="px-1.5 py-1 text-[11.5px] text-warn">{t("settings:env.pinnedMissing")}</li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
