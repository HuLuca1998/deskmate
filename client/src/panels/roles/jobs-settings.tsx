import { Check, LoaderCircle, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Input } from "@/components/ui/input";
import type { JobSettings, Pool, Runner } from "../../../../server/src/contract/jobs.ts";
import { TipButton } from "../../components/tooltip.tsx";
import type { useJobs } from "../../hooks/use-jobs.ts";
import { useT } from "../../i18n/use-t.ts";
import { intIn } from "./jobs-view.ts";

/**
 * 名额与资源（adr-036 §11）：同时几路、每家几路、负载和内存过线就先不放新的、资源池、执行机、默认时限。
 * 主人配容量；管理者派活时只声明用多少。改完点保存才生效，排着的马上按新名额放。
 */

type Jobs = ReturnType<typeof useJobs>;

function Num({
  label,
  value,
  onChange,
  data,
}: {
  label: string;
  value: string;
  onChange(v: string): void;
  data: string;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex flex-col gap-1">
      <span className="text-caption text-muted-foreground">{label}</span>
      <Input
        id={id}
        value={value}
        data-quota={data}
        inputMode="numeric"
        onChange={(e) => onChange(e.currentTarget.value)}
        className="h-7 w-full text-xs tabular-nums"
      />
    </label>
  );
}

const poolText = (p: Pool) => (p.kind === "numbered" ? (p.values ?? []).join(",") : String(p.capacity ?? 1));

export function JobSettingsForm({ jobs }: { jobs: Jobs }) {
  const { t } = useT();
  const s = jobs.state?.settings;
  const [f, setF] = useState<Record<string, string>>({});
  const [pools, setPools] = useState<{ uid: number; name: string; kind: Pool["kind"]; text: string }[]>([]);
  const [runners, setRunners] = useState<(Runner & { uid: number })[]>([]);
  const [seq, setSeq] = useState(0);
  const uid = () => {
    setSeq((n) => n + 1);
    return Date.now() + seq;
  };
  useEffect(() => {
    if (!s) return;
    setF({
      total: String(s.total),
      codex: String(s.perAgent.codex),
      agy: String(s.perAgent.agy),
      load: String(s.loadPerCore),
      mem: String(s.minFreeMemPct),
      soft: String(Math.round(s.softS / 60)),
      quiet: String(Math.round(s.quietS / 60)),
    });
    setPools(s.pools.map((p, i) => ({ uid: i, name: p.name, kind: p.kind, text: poolText(p) })));
    setRunners(s.runners.map((r, i) => ({ ...r, uid: i })));
  }, [s]);
  if (!s) return null;
  const next = (): JobSettings | undefined => {
    const total = intIn(f.total ?? "", 1, 64);
    const codex = intIn(f.codex ?? "", 0, 64);
    const agy = intIn(f.agy ?? "", 0, 64);
    // 清空了的不当成 0：Number("") 是 0，会把「负载上限」「可用内存下限」这两道保护悄悄关掉
    const load = (f.load ?? "").trim() === "" ? Number.NaN : Number(f.load);
    const mem = (f.mem ?? "").trim() === "" ? Number.NaN : Number(f.mem);
    const soft = intIn(f.soft ?? "", 1, 24 * 60);
    const quiet = intIn(f.quiet ?? "", 0, 24 * 60);
    if (total === undefined || codex === undefined || agy === undefined || soft === undefined || quiet === undefined)
      return undefined;
    if (!Number.isFinite(load) || load < 0 || !Number.isFinite(mem) || mem < 0 || mem > 90) return undefined;
    const ps: Pool[] = [];
    for (const p of pools) {
      const name = p.name.trim();
      if (!/^[\w.:-]{1,64}$/.test(name)) return undefined;
      if (p.kind === "count") {
        const cap = intIn(p.text, 1, 1000);
        if (cap === undefined) return undefined;
        ps.push({ name, kind: "count", capacity: cap });
      } else {
        const values = p.text
          .split(",")
          .map((v) => v.trim())
          .filter(Boolean);
        if (!values.length) return undefined;
        ps.push({ name, kind: "numbered", values });
      }
    }
    const rs = runners
      .filter((r) => r.name.trim() && r.template.trim())
      .map((r) => ({ name: r.name.trim(), template: r.template.trim() }));
    return {
      ...s,
      total,
      perAgent: { codex, agy },
      loadPerCore: load,
      minFreeMemPct: mem,
      softS: soft * 60,
      quietS: quiet * 60,
      pools: ps,
      runners: rs,
    };
  };
  const ready = next();
  const set = (k: string) => (v: string) => setF((o) => ({ ...o, [k]: v }));
  return (
    <div
      data-job-settings=""
      className="flex flex-col gap-3.5 rounded-xl bg-card p-4 shadow-tile ring-1 ring-inset ring-border"
    >
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Num label={t("dispatch:jobs.quota.total")} value={f.total ?? ""} onChange={set("total")} data="total" />
        <Num label={t("dispatch:jobs.quota.codex")} value={f.codex ?? ""} onChange={set("codex")} data="codex" />
        <Num label={t("dispatch:jobs.quota.agy")} value={f.agy ?? ""} onChange={set("agy")} data="agy" />
        <Num label={t("dispatch:jobs.quota.load")} value={f.load ?? ""} onChange={set("load")} data="load" />
        <Num label={t("dispatch:jobs.quota.mem")} value={f.mem ?? ""} onChange={set("mem")} data="mem" />
        <Num label={t("dispatch:jobs.quota.soft")} value={f.soft ?? ""} onChange={set("soft")} data="soft" />
        <Num label={t("dispatch:jobs.quota.quiet")} value={f.quiet ?? ""} onChange={set("quiet")} data="quiet" />
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-foreground">{t("dispatch:jobs.quota.pools")}</span>
          <TipButton
            label={t("dispatch:jobs.quota.addPool")}
            type="button"
            variant="ghost"
            size="icon-sm"
            data-pool-add=""
            onClick={() => setPools((p) => [...p, { uid: uid(), name: "", kind: "count", text: "1" }])}
            className="rounded-md text-muted-foreground"
          >
            <Plus />
          </TipButton>
        </div>
        {pools.length === 0 ? (
          <span className="text-caption text-muted-foreground">{t("dispatch:jobs.quota.noPools")}</span>
        ) : null}
        {pools.map((p, i) => (
          <div key={p.uid} className="flex items-center gap-1.5">
            <Input
              value={p.name}
              placeholder={t("dispatch:jobs.quota.poolName")}
              onChange={(e) => {
                const v = e.currentTarget.value;
                setPools((all) => all.map((x, j) => (j === i ? { ...x, name: v } : x)));
              }}
              className="h-7 flex-1 font-mono text-xs"
            />
            <select
              value={p.kind}
              aria-label={t("dispatch:jobs.quota.poolKind")}
              onChange={(e) => {
                const v = e.currentTarget.value === "numbered" ? "numbered" : "count";
                setPools((all) => all.map((x, j) => (j === i ? { ...x, kind: v } : x)));
              }}
              className="h-7 rounded-md border border-input bg-transparent px-1.5 text-xs text-foreground"
            >
              <option value="count">{t("dispatch:jobs.quota.count")}</option>
              <option value="numbered">{t("dispatch:jobs.quota.numbered")}</option>
            </select>
            <Input
              value={p.text}
              placeholder={t(p.kind === "count" ? "dispatch:jobs.quota.capacity" : "dispatch:jobs.quota.values")}
              onChange={(e) => {
                const v = e.currentTarget.value;
                setPools((all) => all.map((x, j) => (j === i ? { ...x, text: v } : x)));
              }}
              className="h-7 flex-1 font-mono text-xs"
            />
            <TipButton
              label={t("dispatch:jobs.quota.remove")}
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setPools((all) => all.filter((_, j) => j !== i))}
              className="rounded-md text-muted-foreground hover:text-destructive"
            >
              <Trash2 />
            </TipButton>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-foreground">{t("dispatch:jobs.quota.runners")}</span>
          <TipButton
            label={t("dispatch:jobs.quota.addRunner")}
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => setRunners((r) => [...r, { uid: uid(), name: "", template: "" }])}
            className="rounded-md text-muted-foreground"
          >
            <Plus />
          </TipButton>
        </div>
        <span className="text-caption leading-relaxed text-muted-foreground">
          {t("dispatch:jobs.quota.runnerNote")}
        </span>
        {runners.map((r, i) => (
          <div key={r.uid} className="flex items-center gap-1.5">
            <Input
              value={r.name}
              placeholder={t("dispatch:jobs.quota.runnerName")}
              onChange={(e) => {
                const v = e.currentTarget.value;
                setRunners((all) => all.map((x, j) => (j === i ? { ...x, name: v } : x)));
              }}
              className="h-7 w-32 font-mono text-xs"
            />
            <Input
              value={r.template}
              placeholder="remote_make.sh {workspace} {args}"
              onChange={(e) => {
                const v = e.currentTarget.value;
                setRunners((all) => all.map((x, j) => (j === i ? { ...x, template: v } : x)));
              }}
              className="h-7 flex-1 font-mono text-xs"
            />
            <TipButton
              label={t("dispatch:jobs.quota.remove")}
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setRunners((all) => all.filter((_, j) => j !== i))}
              className="rounded-md text-muted-foreground hover:text-destructive"
            >
              <Trash2 />
            </TipButton>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-end gap-2">
        {!ready ? <span className="text-caption text-warn">{t("dispatch:jobs.quota.invalid")}</span> : null}
        <TipButton
          label={t("dispatch:jobs.quota.save")}
          type="button"
          size="icon-sm"
          data-quota-save=""
          disabled={!ready || jobs.saveSettings.pending}
          onClick={() => ready && void jobs.saveSettings.run(ready)}
          className="rounded-md"
        >
          {jobs.saveSettings.pending ? <LoaderCircle className="animate-spin" /> : <Check />}
        </TipButton>
      </div>
    </div>
  );
}
