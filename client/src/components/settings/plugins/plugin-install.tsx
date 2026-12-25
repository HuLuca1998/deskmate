import { LoaderCircle, Search } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import type { StagedPlugin } from "../../../../../server/src/contract/plugins/info.ts";
import { usePluginActions } from "../../../hooks/use-plugins.ts";
import { useT } from "../../../i18n/use-t.ts";
import { TipButton } from "../../tooltip.tsx";
import { StagedCard } from "./plugin-staged.tsx";

/**
 * 「从地址安装」（docs/adr-009-外来插件与热安装.md §4）：填 git 地址或本机路径（可选 tag/分支）→ 检查 →
 * 给主人看名字、来源、提交号、权限 → 主人点头才装。检查要拉代码，可能要几秒，按钮转圈。
 */
export function PluginInstallControl() {
  const { t } = useT();
  const actions = usePluginActions();
  const [source, setSource] = useState("");
  const [ref, setRef] = useState("");
  const [staged, setStaged] = useState<StagedPlugin | undefined>(undefined);
  const [failed, setFailed] = useState<string | undefined>(undefined);
  const checking = actions.inspect.pending;
  const check = t("plugins:install.check");

  const inspect = async () => {
    const s = source.trim();
    if (!s || checking) return;
    setStaged(undefined);
    setFailed(undefined);
    const got = await actions.inspect.run(s, ref.trim() || undefined);
    if (got) setStaged(got);
    // 没查成：出错的提示条几秒就消失，这里在输入框下面留一行，主人回头看还知道是哪个地址没成
    else setFailed(s);
  };

  const approve = async () => {
    if (!staged) return;
    const list = await actions.install.run(staged.token);
    if (!list) return;
    toast.success(t("plugins:install.done", { name: staged.manifest.name }));
    setStaged(undefined);
    setSource("");
    setRef("");
  };

  return (
    <div className="flex flex-col gap-3">
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void inspect();
        }}
      >
        <Input
          value={source}
          placeholder={t("plugins:install.source")}
          aria-label={t("plugins:install.source")}
          spellCheck={false}
          className="h-8 min-w-0 flex-1 font-mono text-xs select-text md:text-xs"
          onChange={(event) => {
            setSource(event.currentTarget.value);
            setFailed(undefined);
          }}
        />
        <Input
          value={ref}
          placeholder={t("plugins:install.ref")}
          aria-label={t("plugins:install.ref")}
          spellCheck={false}
          className="h-8 w-36 font-mono text-xs select-text md:text-xs"
          onChange={(event) => setRef(event.currentTarget.value)}
        />
        <TipButton
          label={check}
          type="submit"
          variant="secondary"
          size="icon"
          aria-busy={checking || undefined}
          disabled={!source.trim() || checking}
          className="rounded-lg"
        >
          {checking ? <LoaderCircle className="animate-spin" /> : <Search />}
        </TipButton>
      </form>
      {failed ? (
        <p role="alert" data-plugin-install-failed="" className="m-0 text-caption break-all text-destructive">
          {t("plugins:install.failed", { source: failed })}
        </p>
      ) : null}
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
