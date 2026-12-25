import { Check, LoaderCircle, Lock, Plus, ShieldAlert, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { readPastedConfig } from "../../../../../server/src/contract/mcp.ts";
import { useT } from "../../../i18n/use-t.ts";
import { TipButton } from "../../tooltip.tsx";
import { Segmented } from "../segmented.tsx";
import { type KeyValueRow, parseArgsLines, parseKeyValues } from "./mcp-helpers.ts";

/**
 * 贴的配置哪里不对，说成一句话。以前不管什么错都是同一句「格式暂时无法解析」：
 * JSON 坏了、里面一个服务都没有、某一个服务既没有命令也没有网址，主人分不出是哪种
 */
function pasteProblem(bad: readonly string[], t: ReturnType<typeof useT>["t"]): string {
  if (bad.length === 0) return t("mcp:add.pasteTooMany");
  if (bad.length === 1 && bad[0] === "json") return t("mcp:add.pasteBadJson");
  if (bad.length === 1 && bad[0] === "mcpServers") return t("mcp:add.pasteEmpty");
  return t("mcp:add.pasteBadServers", { names: bad.join(", ") });
}

type AddMode = "paste" | "form";
type TransportKind = "stdio" | "http";

export interface FormServerPayload {
  name: string;
  description?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
}

interface AddMcpDialogProps {
  open: boolean;
  pending: boolean;
  onClose(): void;
  onAddConfig(config: string): Promise<boolean>;
  onAddServer(server: FormServerPayload): Promise<boolean>;
}

const PASTE_PLACEHOLDER = `{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem@1.0.0", "/tmp"]
    }
  }
}`;

function KeyValueEditor(props: {
  label: string;
  rows: readonly KeyValueRow[];
  onAdd(): void;
  onChange(id: string, field: "key" | "value", next: string): void;
  onRemove(id: string): void;
}) {
  const { t } = useT();
  const addLabel = t("mcp:add.addPair");
  const removeLabel = t("mcp:add.removePair");
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground">{props.label}</span>
        <TipButton
          label={addLabel}
          type="button"
          variant="secondary"
          size="icon-xs"
          onClick={props.onAdd}
          className="rounded-sm"
        >
          <Plus />
        </TipButton>
      </div>
      {props.rows.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          {props.rows.map((row) => (
            <div key={row.id} className="flex items-center gap-1.5">
              <Input
                value={row.key}
                placeholder={t("mcp:add.keyPlaceholder")}
                aria-label={t("mcp:add.keyPlaceholder")}
                spellCheck={false}
                className="h-8 w-36 shrink-0 font-mono text-xs select-text sm:w-44 md:text-xs"
                onChange={(event) => props.onChange(row.id, "key", event.currentTarget.value)}
              />
              <Input
                value={row.value}
                placeholder={t("mcp:add.valuePlaceholder")}
                aria-label={t("mcp:add.valuePlaceholder")}
                spellCheck={false}
                className="h-8 min-w-0 flex-1 font-mono text-xs select-text md:text-xs"
                onChange={(event) => props.onChange(row.id, "value", event.currentTarget.value)}
              />
              <TipButton
                label={removeLabel}
                type="button"
                variant="ghost"
                size="icon-sm"
                className="shrink-0 rounded-md text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                onClick={() => props.onRemove(row.id)}
              >
                <X />
              </TipButton>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** 添加 MCP 对话框：支持贴通用 JSON 配置与填表两种加法（docs/adr-016 §3） */
export function AddMcpDialog(props: AddMcpDialogProps) {
  const { t } = useT();
  const [mode, setMode] = useState<AddMode>("paste");
  const [pasteText, setPasteText] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [transport, setTransport] = useState<TransportKind>("stdio");
  const [command, setCommand] = useState("");
  const [argsText, setArgsText] = useState("");
  const [url, setUrl] = useState("");
  const [pairs, setPairs] = useState<KeyValueRow[]>([]);
  const nextRowId = useRef(1);

  useEffect(() => {
    if (!props.open) return;
    setPasteText("");
    setName("");
    setDescription("");
    setTransport("stdio");
    setCommand("");
    setArgsText("");
    setUrl("");
    setPairs([]);
  }, [props.open]);

  const parsedPaste = useMemo(() => {
    const trimmed = pasteText.trim();
    if (!trimmed) return undefined;
    return readPastedConfig(trimmed);
  }, [pasteText]);

  const canSubmit =
    mode === "paste"
      ? // 贴的配置读不懂时不让提交：以前按钮照样亮着，点了才由服务拒绝
        parsedPaste?.ok === true
      : name.trim().length > 0 && (transport === "stdio" ? command.trim().length > 0 : url.trim().length > 0);

  const addPair = () => {
    const id = `kv-${nextRowId.current++}`;
    setPairs((prev) => [...prev, { id, key: "", value: "" }]);
  };

  const updatePair = (id: string, field: "key" | "value", value: string) => {
    setPairs((prev) => prev.map((row) => (row.id === id ? { ...row, [field]: value } : row)));
  };

  const removePair = (id: string) => {
    setPairs((prev) => prev.filter((row) => row.id !== id));
  };

  const submit = async () => {
    if (!canSubmit || props.pending) return;
    if (mode === "paste") {
      const ok = await props.onAddConfig(pasteText.trim());
      if (ok) {
        toast.success(t("mcp:add.added"));
        props.onClose();
      }
      return;
    }
    const kv = parseKeyValues(pairs);
    const desc = description.trim();
    const payload: FormServerPayload =
      transport === "stdio"
        ? {
            name: name.trim(),
            ...(desc ? { description: desc } : {}),
            command: command.trim(),
            args: parseArgsLines(argsText),
            env: kv,
          }
        : {
            name: name.trim(),
            ...(desc ? { description: desc } : {}),
            url: url.trim(),
            headers: kv,
          };
    const ok = await props.onAddServer(payload);
    if (ok) {
      toast.success(t("mcp:add.added"));
      props.onClose();
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[min(680px,calc(100%-48px))] w-[min(560px,calc(100%-40px))] max-w-none flex-col gap-0 overflow-hidden p-0 shadow-dialog sm:max-w-none"
      >
        <header className="flex h-[48px] shrink-0 items-center justify-between pr-2.5 pl-5 shadow-[inset_0_-1px_0_var(--border)]">
          <DialogTitle className="text-sm font-semibold">{t("mcp:add.title")}</DialogTitle>
          <TipButton
            label={t("common:close")}
            shortcut="Esc"
            side="bottom"
            variant="ghost"
            size="icon-sm"
            onClick={props.onClose}
            className="rounded-md"
          >
            <X />
          </TipButton>
        </header>

        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="flex items-center justify-between gap-3 border-b border-border/70 bg-secondary/20 px-5 py-3">
            <span className="text-xs font-medium text-muted-foreground">{t("mcp:add.modeLabel")}</span>
            <Segmented<AddMode>
              label={t("mcp:add.modeLabel")}
              value={mode}
              options={[
                { value: "paste", label: t("mcp:add.modePaste") },
                { value: "form", label: t("mcp:add.modeForm") },
              ]}
              onChange={setMode}
            />
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-5 py-4">
            {mode === "paste" ? (
              <div className="flex flex-col gap-2">
                <label htmlFor="mcp-paste-config" className="text-xs font-medium text-foreground">
                  {t("mcp:add.pasteLabel")}
                </label>
                <p className="m-0 text-xs leading-relaxed text-muted-foreground">{t("mcp:add.pasteHint")}</p>
                <textarea
                  id="mcp-paste-config"
                  rows={9}
                  value={pasteText}
                  placeholder={PASTE_PLACEHOLDER}
                  spellCheck={false}
                  className="w-full resize-y rounded-lg border border-input bg-transparent p-3 font-mono text-xs leading-relaxed text-foreground transition-colors duration-(--dur-1) outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30 select-text"
                  onChange={(event) => setPasteText(event.currentTarget.value)}
                />
                {parsedPaste ? (
                  <p
                    className={cn(
                      "m-0 rounded-md px-2.5 py-1.5 text-xs",
                      parsedPaste.ok ? "bg-ok/12 text-ok" : "bg-warn/12 text-warn",
                    )}
                  >
                    {parsedPaste.ok
                      ? t("mcp:add.pasteParsed", {
                          count: parsedPaste.servers.length,
                          names: parsedPaste.servers.map((s) => s.name).join(", "),
                        })
                      : pasteProblem(parsedPaste.bad, t)}
                  </p>
                ) : null}
              </div>
            ) : (
              <div className="flex flex-col gap-3.5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="mcp-form-name" className="text-xs font-medium text-foreground">
                      {t("mcp:add.name")}
                    </label>
                    <Input
                      id="mcp-form-name"
                      value={name}
                      maxLength={40}
                      placeholder={t("mcp:add.namePlaceholder")}
                      className="h-8 text-xs select-text md:text-xs"
                      onChange={(event) => setName(event.currentTarget.value)}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="mcp-form-desc" className="text-xs font-medium text-foreground">
                      {t("mcp:add.description")}
                    </label>
                    <Input
                      id="mcp-form-desc"
                      value={description}
                      maxLength={300}
                      placeholder={t("mcp:add.descriptionPlaceholder")}
                      className="h-8 text-xs select-text md:text-xs"
                      onChange={(event) => setDescription(event.currentTarget.value)}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-lg bg-secondary/35 px-3 py-2 shadow-[inset_0_0_0_1px_var(--border)]">
                  <span className="text-xs font-medium text-foreground">{t("mcp:add.transport")}</span>
                  <Segmented<TransportKind>
                    label={t("mcp:add.transport")}
                    value={transport}
                    options={[
                      { value: "stdio", label: t("mcp:kind.stdio") },
                      { value: "http", label: t("mcp:kind.http") },
                    ]}
                    onChange={(next) => {
                      setTransport(next);
                      setPairs([]);
                    }}
                  />
                </div>

                {transport === "stdio" ? (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="mcp-form-cmd" className="text-xs font-medium text-foreground">
                        {t("mcp:add.command")}
                      </label>
                      <Input
                        id="mcp-form-cmd"
                        value={command}
                        placeholder={t("mcp:add.commandPlaceholder")}
                        spellCheck={false}
                        className="h-8 font-mono text-xs select-text md:text-xs"
                        onChange={(event) => setCommand(event.currentTarget.value)}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="mcp-form-args" className="text-xs font-medium text-foreground">
                        {t("mcp:add.args")}
                      </label>
                      <textarea
                        id="mcp-form-args"
                        rows={3}
                        value={argsText}
                        placeholder={t("mcp:add.argsPlaceholder")}
                        spellCheck={false}
                        className="w-full resize-y rounded-lg border border-input bg-transparent px-2.5 py-2 font-mono text-xs leading-relaxed text-foreground transition-colors duration-(--dur-1) outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30 select-text"
                        onChange={(event) => setArgsText(event.currentTarget.value)}
                      />
                    </div>
                    <KeyValueEditor
                      label={t("mcp:add.env")}
                      rows={pairs}
                      onAdd={addPair}
                      onChange={updatePair}
                      onRemove={removePair}
                    />
                  </>
                ) : (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="mcp-form-url" className="text-xs font-medium text-foreground">
                        {t("mcp:add.url")}
                      </label>
                      <Input
                        id="mcp-form-url"
                        value={url}
                        placeholder={t("mcp:add.urlPlaceholder")}
                        spellCheck={false}
                        className="h-8 font-mono text-xs select-text md:text-xs"
                        onChange={(event) => setUrl(event.currentTarget.value)}
                      />
                    </div>
                    <KeyValueEditor
                      label={t("mcp:add.headers")}
                      rows={pairs}
                      onAdd={addPair}
                      onChange={updatePair}
                      onRemove={removePair}
                    />
                  </>
                )}
              </div>
            )}

            {/* 安全与加密提示：写清本机命令运行身份与密钥加密保存 */}
            <div className="flex flex-col gap-1.5 rounded-lg bg-secondary/45 px-3.5 py-2.5 text-xs text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">
              <div className="flex items-start gap-2">
                <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
                <span className="leading-relaxed">{t("mcp:add.noticeExec")}</span>
              </div>
              <div className="flex items-start gap-2">
                <Lock className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="leading-relaxed">{t("mcp:add.noticeEncrypt")}</span>
              </div>
            </div>
          </div>

          <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-border/80 bg-secondary/20 px-5 py-3">
            <TipButton
              label={t("mcp:add.cancel")}
              type="button"
              variant="secondary"
              size="icon"
              disabled={props.pending}
              onClick={props.onClose}
              className="rounded-lg"
            >
              <X />
            </TipButton>
            <TipButton
              label={t("mcp:add.submit")}
              type="submit"
              size="icon"
              aria-busy={props.pending || undefined}
              disabled={!canSubmit || props.pending}
              className="rounded-lg"
            >
              {props.pending ? <LoaderCircle className="animate-spin" /> : <Check />}
            </TipButton>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
