import { ArrowUpCircle, Check, Copy, LoaderCircle, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ToolCopy, ToolView } from "../../../../../server/src/contract/environment.ts";
import { useEnvironment } from "../../../hooks/use-environment.ts";
import { useT } from "../../../i18n/use-t.ts";
import { ConfirmDialog } from "../../shell/project-menu-dialogs.tsx";
import { Tip } from "../../tooltip.tsx";
import { envStore } from "./env-store.ts";
import { sourceLabel, tilde, updating } from "./env-view.ts";
import { ToolIconBtn } from "./environment-tool-parts.tsx";

/**
 * 「环境」卡片展开后的详情与多份切换区（product.md 第 91 条）：
 * 单份时展示路径、软链实际指向与一键复制；
 * 多份时提供单选列表（首项「自动」+ 每一份的来源、路径、在用/不在 PATH 标记、版本、更新与卸载）。
 */

/** 单次点击复制路径，短暂切到绿勾反馈 */
function CopyPathBtn({ path }: { path: string }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = () => {
    void navigator.clipboard.writeText(path).then(
      () => {
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1500);
      },
      () => {
        // 剪贴板不可用时静默
      },
    );
  };

  const label = t(copied ? "settings:env.copiedPath" : "settings:env.copyPath");
  return (
    <Tip label={label}>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={label}
        onClick={copy}
        className="dm-touch-target shrink-0 rounded-sm text-muted-foreground hover:text-foreground"
      >
        {copied ? <Check className="text-ok" /> : <Copy />}
      </Button>
    </Tip>
  );
}

function RadioDot({ on }: { on: boolean }) {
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

/** 多份时的一行版本选择 */
function CopySelectorRow({ tool, copy, home }: { tool: ToolView; copy: ToolCopy; home: string | undefined }) {
  const { t } = useT();
  const { env, choose, remove } = useEnvironment();
  const [confirmRemove, setConfirmRemove] = useState(false);

  const using = copy.real === tool.active;
  const picked = tool.pinned === copy.real;
  const src = sourceLabel(copy);
  const toolName = t(`settings:env.tool.${tool.id}.name`);

  return (
    <li
      className={cn(
        "flex items-center gap-2.5 px-3 py-2 transition-colors duration-(--dur-1) hover:bg-secondary/45",
        (picked || using) && "bg-primary/[0.04]",
      )}
    >
      <Tip label={t("settings:env.pin")}>
        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md text-left">
          <input
            type="radio"
            name={`env-${tool.id}`}
            className="peer sr-only"
            checked={picked}
            onChange={() => void choose.run(tool.id, copy.real)}
          />
          <RadioDot on={picked} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="font-medium text-foreground">{t(src.key, src.params)}</span>
              {using ? (
                <span className="rounded-full bg-primary/14 px-1.5 py-0.5 text-2xs leading-none font-medium text-primary">
                  {t("settings:env.using")}
                </span>
              ) : null}
              {!copy.onPath ? (
                <span className="rounded-full bg-secondary px-1.5 py-0.5 text-2xs leading-none text-muted-foreground">
                  {t("settings:env.offPath")}
                </span>
              ) : null}
            </span>
            <span className="truncate font-mono text-caption text-muted-foreground select-text">
              {tilde(copy.path, home)}
            </span>
          </span>
        </label>
      </Tip>

      <div className="flex shrink-0 items-center gap-1.5">
        {copy.latest ? (
          <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-1.5 py-0.5 font-mono text-caption font-medium text-primary tabular-nums">
            <span>{copy.version ?? "?"}</span>
            <span aria-hidden>→</span>
            <span>{copy.latest}</span>
          </span>
        ) : (
          <span className="font-mono text-caption text-muted-foreground tabular-nums">{copy.version ?? "?"}</span>
        )}
        <CopyPathBtn path={copy.path} />
        {updating(env, tool.id, copy.real) ? (
          <ToolIconBtn
            tone="primary"
            disabled
            icon={<LoaderCircle className="animate-spin" />}
            label={t("settings:env.updating")}
            onClick={() => {}}
          />
        ) : copy.latest && copy.updatable ? (
          <ToolIconBtn
            tone="primary"
            icon={<ArrowUpCircle />}
            label={t("settings:env.updateTo", { version: copy.latest })}
            onClick={() => envStore.ask([{ tool: tool.id, action: "update", copy: copy.real }])}
          />
        ) : null}
        {copy.removable ? (
          <>
            <span aria-hidden className="mx-0.5 h-3.5 w-px bg-border" />
            <ToolIconBtn
              tone="danger"
              icon={<Trash2 />}
              label={t("settings:env.remove")}
              onClick={() => setConfirmRemove(true)}
            />
          </>
        ) : null}
      </div>

      {copy.removable ? (
        <ConfirmDialog
          open={confirmRemove}
          pending={remove.pending}
          onClose={() => setConfirmRemove(false)}
          title={t("settings:env.removeTitle", { name: toolName })}
          note={t("settings:env.removeNote")}
          confirm={t("settings:env.remove")}
          onConfirm={() => void remove.run(tool.id).then(() => setConfirmRemove(false))}
        />
      ) : null}
    </li>
  );
}

/** 展开后的抽屉：多份版本单选，或单份的路径与软链详情 */
export function ToolDetailsDrawer({
  tool,
  activeCopy,
  home,
}: {
  tool: ToolView;
  activeCopy: ToolCopy | undefined;
  home: string | undefined;
}) {
  const { t } = useT();
  const { choose } = useEnvironment();
  const multi = tool.copies.length > 1;

  return (
    <div className="border-t border-border/65 bg-secondary/20 px-3.5 py-2.5">
      {multi ? (
        <div className="flex flex-col gap-1.5">
          <span className="px-0.5 text-caption font-medium text-muted-foreground">{t("settings:env.switchHint")}</span>
          <ul className="m-0 flex list-none flex-col divide-y divide-border/60 overflow-hidden rounded-lg bg-background/75 p-0 shadow-[inset_0_0_0_1px_var(--border)]">
            <li
              className={cn(
                "flex items-center px-3 py-2 transition-colors duration-(--dur-1) hover:bg-secondary/45",
                !tool.pinned && "bg-primary/[0.04]",
              )}
            >
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left text-xs">
                <input
                  type="radio"
                  name={`env-${tool.id}`}
                  className="peer sr-only"
                  checked={!tool.pinned}
                  onChange={() => void choose.run(tool.id, null)}
                />
                <RadioDot on={!tool.pinned} />
                <span className="font-medium text-foreground">{t("settings:env.auto")}</span>
                <span className="truncate text-caption text-muted-foreground">{t("settings:env.autoNote")}</span>
              </label>
            </li>
            {tool.copies.map((c) => (
              <CopySelectorRow key={c.real} tool={tool} copy={c} home={home} />
            ))}
          </ul>
        </div>
      ) : activeCopy ? (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-background/75 px-3 py-2 shadow-[inset_0_0_0_1px_var(--border)]">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <Tip label={activeCopy.path}>
              <code className="truncate font-mono text-caption text-foreground/90 select-text">
                {tilde(activeCopy.path, home)}
              </code>
            </Tip>
            {activeCopy.real !== activeCopy.path ? (
              <Tip label={activeCopy.real}>
                <span className="truncate font-mono text-2xs text-muted-foreground select-text">
                  {t("settings:env.realPath")}: {tilde(activeCopy.real, home)}
                </span>
              </Tip>
            ) : null}
          </div>
          <CopyPathBtn path={activeCopy.path} />
        </div>
      ) : null}
    </div>
  );
}
