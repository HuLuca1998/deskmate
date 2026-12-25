import { toast } from "sonner";
import type { Project } from "../../../../server/src/contract/chat/views.ts";
import { i18n } from "../../i18n/index.ts";

/**
 * 加完项目：提示条说加了哪个，侧栏滚到它、亮一下（找茬外壳 #10）。
 * 新项目排在列表最后，不滚过去主人看不见加没加上
 */
export function revealAddedProject(project: Project | null | undefined, already = false): void {
  if (!project) return;
  // 这个文件夹本来就在清单里：照样滚过去亮一下，但话要说对，不能再说一遍「已加入」
  if (already) toast.info(String(i18n.t("shell:projects.alreadyAdded", { name: project.name })));
  else toast.success(String(i18n.t("shell:projects.added", { name: project.name })));
  // 等清单重画出这一行再找
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(`[data-project-id="${CSS.escape(project.id)}"]`);
      if (!row) return;
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      row.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
      row.classList.remove("dm-just-added");
      void row.offsetWidth;
      row.classList.add("dm-just-added");
      setTimeout(() => row.classList.remove("dm-just-added"), 1800);
    }),
  );
}
