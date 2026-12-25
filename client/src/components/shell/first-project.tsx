import { FolderPlus } from "lucide-react";
import { useState } from "react";
import { useChatActions, useProjects } from "../../hooks/use-chat.ts";
import { useT } from "../../i18n/use-t.ts";
import { inClient } from "../../lib/platform.ts";
import { TipButton } from "../tooltip.tsx";
import { FolderPickerDialog } from "./folder-picker-dialog.tsx";
import { revealAddedProject } from "./project-added.ts";

const NONE: ReadonlySet<string> = new Set();

/**
 * 一个项目都没有时，首页顶上的一条：现在缺什么、下一步点哪里。
 * 以前首页只有问候和时钟，唯一的引导是侧栏里的一张小卡；侧栏收成图标或藏起来之后，就什么都没说了（走查）。
 * 自己带着加项目的那一套（客户端里是系统的选文件夹框，浏览器里是自绘的那个），不指望侧栏在。
 * 清单还没取到时不画（不能把「还不知道」说成「没有」）；有了项目就不画。
 * 它自己占一行高度，不盖在组件上面：首页的格子按剩下的大小重新摆（只在它出现、消失时各算一次）
 */
export function FirstProject() {
  const { t } = useT();
  const projects = useProjects();
  const actions = useChatActions();
  const [picking, setPicking] = useState(false);
  if (!projects || projects.length > 0) return null;
  const add = () => {
    if (inClient) void actions.addProject.run().then((p) => revealAddedProject(p));
    else setPicking(true);
  };
  return (
    <div data-first-project="" className="flex shrink-0 justify-center px-4 pt-4">
      <div className="flex max-w-full items-center gap-3 rounded-xl bg-secondary/40 py-2 pr-2 pl-3.5 ring-1 ring-border/70">
        <p className="m-0 min-w-0 text-sm leading-relaxed text-muted-foreground">
          <span className="text-foreground">{t("shell:home.firstTitle")}</span> {t("shell:home.firstHint")}
        </p>
        <TipButton
          label={t("shell:projects.add")}
          size="icon-sm"
          onClick={add}
          disabled={actions.addProject.pending}
          className="shrink-0 rounded-md"
        >
          <FolderPlus />
        </TipButton>
      </div>
      {picking ? (
        <FolderPickerDialog
          open
          pending={actions.addProject.pending}
          existingPaths={NONE}
          onClose={() => setPicking(false)}
          onConfirm={(path) =>
            void actions.addProject.run(path).then((p) => {
              if (!p) return;
              setPicking(false);
              revealAddedProject(p);
            })
          }
        />
      ) : null}
    </div>
  );
}
