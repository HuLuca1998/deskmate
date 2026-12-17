import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  PROJECT_VARS_MAX,
  VAR_PURPOSE_MAX,
  VAR_VALUE_MAX,
  varNameOk,
} from "../../../../server/src/contract/chat/project-vars.ts";
import type { Project, ProjectVar } from "../../../../server/src/contract/chat/views.ts";
import * as api from "../../api/projects.ts";
import { useAction } from "../../hooks/use-action.ts";
import { useT } from "../../i18n/use-t.ts";
import { Tip } from "../tooltip.tsx";
import { Group, useProjectSaved } from "./parts.tsx";

/**
 * 项目环境变量（product.md 第 147 条、adr-031 §2）：主人填名字、用途和值；值只写不读——
 * 界面上只看得到「已设置」，改的时候留空表示不动原来的值。
 */

const ICON = "rounded-lg";

/** 加一个或改一个：name 为 undefined 是新加 */
function VarForm({ project, initial, onDone }: { project: Project; initial?: ProjectVar; onDone(): void }) {
  const { t } = useT();
  const saved = useProjectSaved();
  const save = useAction(api.saveVar);
  const [name, setName] = useState(initial?.name ?? "");
  const [purpose, setPurpose] = useState(initial?.purpose ?? "");
  const [value, setValue] = useState("");
  const editing = initial !== undefined;
  const taken = !editing && (project.vars ?? []).some((v) => v.name === name);
  const bad = name !== "" && !varNameOk(name);
  const error = bad ? t("shell:projects.vars.nameBad") : taken ? t("shell:projects.vars.nameTaken") : undefined;
  // 新加的要填值；改的时候值留空就是不动
  const ready = name !== "" && !bad && !taken && (editing || value !== "");
  const submit = () => {
    if (!ready || save.pending) return;
    void save.run(project.id, name, purpose.trim(), value === "" ? undefined : value).then((p) => {
      if (!p) return;
      saved(p);
      onDone();
    });
  };
  const cancel = t("shell:projects.vars.cancel");
  const ok = t("shell:projects.vars.save");
  return (
    <form
      data-project-var-form=""
      className="flex flex-col gap-2 py-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Input
        autoFocus={!editing}
        disabled={editing}
        value={name}
        maxLength={64}
        aria-label={t("shell:projects.vars.name")}
        aria-invalid={error ? true : undefined}
        placeholder={t("shell:projects.vars.namePlaceholder")}
        spellCheck={false}
        autoComplete="off"
        className="select-text font-mono"
        // 大写下划线是约定，边打边换，省得主人按 Shift
        onChange={(e) => setName(e.currentTarget.value.toUpperCase().replace(/[\s-]/g, "_"))}
      />
      {error ? <p className="m-0 px-1 text-xs text-destructive">{error}</p> : null}
      <Input
        autoFocus={editing}
        value={purpose}
        maxLength={VAR_PURPOSE_MAX}
        aria-label={t("shell:projects.vars.purpose")}
        placeholder={t("shell:projects.vars.purposePlaceholder")}
        className="select-text"
        onChange={(e) => setPurpose(e.currentTarget.value)}
      />
      <Input
        type="password"
        value={value}
        maxLength={VAR_VALUE_MAX}
        autoComplete="new-password"
        aria-label={t("shell:projects.vars.value")}
        placeholder={t(initial?.set ? "shell:projects.vars.valueKeep" : "shell:projects.vars.valuePlaceholder")}
        className="select-text font-mono"
        onChange={(e) => setValue(e.currentTarget.value)}
      />
      <div className="flex justify-end gap-2 pt-1">
        <Tip label={cancel}>
          <Button
            type="button"
            variant="secondary"
            size="icon-sm"
            aria-label={cancel}
            onClick={onDone}
            className={ICON}
          >
            <X />
          </Button>
        </Tip>
        <Tip label={ok}>
          <Button type="submit" size="icon-sm" aria-label={ok} disabled={!ready || save.pending} className={ICON}>
            <Check />
          </Button>
        </Tip>
      </div>
    </form>
  );
}

function VarRow({ project, v, last, onEdit }: { project: Project; v: ProjectVar; last: boolean; onEdit(): void }) {
  const { t } = useT();
  const saved = useProjectSaved();
  const del = useAction(api.deleteVar);
  const [asking, setAsking] = useState(false);
  const edit = t("shell:projects.vars.edit", { name: v.name });
  const remove = t("shell:projects.vars.delete", { name: v.name });
  return (
    <div
      data-project-var={v.name}
      className={cn("flex flex-col gap-2 py-3", !last && "shadow-[inset_0_-1px_0_var(--border)]")}
    >
      <div className="flex min-h-7 items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <code className="truncate font-mono text-body font-medium text-foreground">{v.name}</code>
            <span
              className={cn(
                "shrink-0 rounded px-1.5 py-0.5 text-2xs",
                v.set ? "bg-secondary text-muted-foreground" : "bg-destructive/10 text-destructive",
              )}
            >
              {t(v.set ? "shell:projects.vars.set" : "shell:projects.vars.unset")}
            </span>
          </div>
          {v.purpose ? <small className="text-xs leading-[1.45] text-muted-foreground">{v.purpose}</small> : null}
        </div>
        <Tip label={edit}>
          <Button variant="ghost" size="icon-sm" aria-label={edit} onClick={onEdit} className={ICON}>
            <Pencil className="size-3.5" />
          </Button>
        </Tip>
        <Tip label={remove}>
          <Button variant="ghost" size="icon-sm" aria-label={remove} onClick={() => setAsking(true)} className={ICON}>
            <Trash2 className="size-3.5" />
          </Button>
        </Tip>
      </div>
      {asking ? (
        // 删掉连存着的值一起没了：让主人拍板，按钮写字（06-ui §5）
        <div className="flex items-center justify-end gap-2 rounded-lg bg-destructive/5 px-3 py-2">
          <span className="min-w-0 flex-1 text-xs text-foreground">
            {t("shell:projects.vars.deleteAsk", { name: v.name })}
          </span>
          <Button variant="secondary" size="sm" onClick={() => setAsking(false)} disabled={del.pending}>
            {t("shell:projects.vars.cancel")}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={del.pending}
            onClick={() => void del.run(project.id, v.name).then(saved)}
          >
            {t("shell:projects.vars.deleteConfirm")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function ProjectVars({ project }: { project: Project }) {
  const { t } = useT();
  // undefined：没在编辑；""：新加；变量名：改那一个
  const [editing, setEditing] = useState<string | undefined>(undefined);
  const vars = project.vars ?? [];
  const add = t("shell:projects.vars.add");
  const full = vars.length >= PROJECT_VARS_MAX;
  return (
    <Group
      title={t("shell:projects.vars.title")}
      // 没有钥匙串（纯 Node 起的服务）：值是明文存的，写明白（adr-031 §2）
      note={t(project.plainSecrets ? "shell:projects.vars.notePlain" : "shell:projects.vars.note")}
      action={
        <Tip label={add}>
          <Button
            variant="ghost"
            size="icon-sm"
            data-project-var-add=""
            aria-label={add}
            disabled={editing !== undefined || full}
            onClick={() => setEditing("")}
            className={ICON}
          >
            <Plus />
          </Button>
        </Tip>
      }
    >
      {vars.length === 0 && editing !== "" ? (
        <p className="m-0 py-3 text-xs leading-[1.45] text-muted-foreground">{t("shell:projects.vars.empty")}</p>
      ) : null}
      {vars.map((v, i) =>
        editing === v.name ? (
          <VarForm key={v.name} project={project} initial={v} onDone={() => setEditing(undefined)} />
        ) : (
          <VarRow
            key={v.name}
            project={project}
            v={v}
            last={i === vars.length - 1 && editing !== ""}
            onEdit={() => setEditing(v.name)}
          />
        ),
      )}
      {editing === "" ? <VarForm project={project} onDone={() => setEditing(undefined)} /> : null}
    </Group>
  );
}
