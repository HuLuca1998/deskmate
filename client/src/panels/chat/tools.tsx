import {
  ArrowRightLeft,
  Brain,
  ChevronRight,
  FileSearch,
  FileText,
  Globe,
  LoaderCircle,
  Pencil,
  Plug,
  Search,
  SlidersHorizontal,
  Terminal,
  Trash2,
  Wrench,
} from "lucide-react";
import { createContext, memo, type ReactNode, useContext, useState } from "react";
import { cn } from "@/lib/utils";
import type { ToolDiff, ToolKind } from "../../../../server/src/contract/chat/events.ts";
import { type ToolItem, toolSettled } from "../../../../server/src/contract/chat/fold.ts";
import { pickView } from "../../../../server/src/contract/chat/tool-views.ts";
import { Collapse } from "../../components/collapse.tsx";
import { Tip } from "../../components/tooltip.tsx";
import { useDuration } from "../../hooks/use-chat.ts";
import { useT } from "../../i18n/use-t.ts";
import { relPath, statOf, stripRoot, toolsSummary } from "./chat-panels.ts";
import { CodeView, DiffView, langOfOutput } from "./code-view.tsx";
import { McpToolRow, ToolStatusIcon } from "./mcp-views.tsx";
import { FileRef, useFileTarget } from "./open-file-context.tsx";
import { isMcpTool, splitToolSegments, toolDisplayTitle } from "./tool-views.ts";

/**
 * 工具调用（adr-017 §4）。每条都只占一行、高度从出现到跑完不变，点开才露出命令、输出和改动：
 * 连着的几条收成一组，组头是一行摘要（「已运行 3 个命令 · 正在 npm test」），默认收着。
 */

const ICONS: Record<ToolKind, typeof Terminal> = {
  execute: Terminal,
  read: FileText,
  edit: Pencil,
  delete: Trash2,
  move: ArrowRightLeft,
  search: Search,
  fetch: Globe,
  think: Brain,
  switch_mode: SlidersHorizontal,
  mcp: Plug,
  other: Wrench,
};
export const toolIcon = (kind: ToolKind) => ICONS[kind];

/** 正等主人点头的工具调用（权限卡还没答）：这些行不转圈、不计时，标「等你点头」——它们没在跑，在等你 */
export const WaitingTools = createContext<ReadonlySet<string>>(new Set());
const GROUP_ICONS = { commands: Terminal, reads: FileSearch, tools: Wrench } as const;

/** 改动行数：+3 −1 */
export function Stat({ added, removed }: { added: number; removed: number }) {
  if (added + removed === 0) return null;
  return (
    <span className="shrink-0 font-mono text-caption tabular-nums">
      {added > 0 ? <span className="text-ok">+{added}</span> : null}
      {removed > 0 ? <span className="ml-1 text-destructive">−{removed}</span> : null}
    </span>
  );
}

/**
 * 可点开的一行，照 AI Elements 的 Trace：图标、标题、小字和箭头挨着排、不铺满整行，悬停只换字色不铺底；
 * 跑着的那行标题上扫一道光（shimmer）；点开的内容挂在左边一条细线下面。
 * 带 filePath 且落在项目内时，把行头拆成左右两个兄弟按钮（不嵌套）：点文件名在右侧打开，点行尾空白/统计/箭头展开。
 */
function Row({
  icon,
  title,
  filePath,
  mono,
  meta,
  open,
  status,
  onToggle,
  children,
  ...data
}: {
  icon: ReactNode;
  title: ReactNode;
  filePath?: string;
  mono?: boolean;
  meta: ReactNode;
  open: boolean;
  /** 照 AI Elements 的 TraceLine：跑着的标题扫光，出错的整行红 */
  status?: "running" | "error";
  onToggle(): void;
  children?: ReactNode;
  "data-tool-group"?: boolean;
}) {
  const { t } = useT();
  const target = useFileTarget(filePath, "link");
  const toggleTip = open ? t("chat:tool.collapse") : t("chat:tool.expand");
  return (
    <div className="min-w-0" data-status={status}>
      {filePath && target ? (
        <div
          {...data}
          className="group/row flex h-7 in-data-[status=error]:text-destructive w-fit max-w-full min-w-0 items-center rounded-md text-body text-muted-foreground transition-colors duration-(--dur-1) hover:text-foreground"
        >
          <FileRef raw={filePath} mode="link" variant="row" icon={icon} fallback={null}>
            {title}
          </FileRef>
          <Tip label={toggleTip}>
            <button
              type="button"
              aria-expanded={open}
              aria-label={toggleTip}
              onClick={onToggle}
              className="dm-press-row flex h-full shrink-0 cursor-pointer items-center gap-2 rounded-md pr-1 pl-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {meta}
              <ChevronRight
                aria-hidden
                className={cn(
                  "size-3.5 shrink-0 opacity-50 transition-transform duration-(--dur-1)",
                  open && "rotate-90",
                )}
              />
            </button>
          </Tip>
        </div>
      ) : (
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          {...data}
          className="dm-press-row group/row flex h-7 w-fit max-w-full min-w-0 cursor-pointer items-center gap-2 rounded-md pr-1 text-left text-body text-muted-foreground outline-none transition-colors duration-(--dur-1) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring in-data-[status=error]:text-destructive"
        >
          {icon}
          <span className={cn("min-w-0 truncate", mono && "font-mono text-xs", status === "running" && "shimmer")}>
            {title}
          </span>
          {meta}
          <ChevronRight
            aria-hidden
            className={cn("size-3.5 shrink-0 opacity-50 transition-transform duration-(--dur-1)", open && "rotate-90")}
          />
        </button>
      )}
      <Collapse open={open}>{children}</Collapse>
    </div>
  );
}

function Diff({ diff, root }: { diff: ToolDiff; root: string | undefined }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const stat = statOf(diff);
  return (
    <Row
      icon={<FileText className="size-3.5 shrink-0 opacity-70" aria-hidden />}
      title={relPath(diff.path, root)}
      filePath={diff.path}
      mono
      meta={
        diff.old === null ? <span className="text-caption text-ok">{t("chat:tool.newFile")}</span> : <Stat {...stat} />
      }
      open={open}
      onToggle={() => setOpen((v) => !v)}
    >
      <div className="pt-1">{open ? <DiffView old={diff.old} neu={diff.new} path={diff.path} /> : null}</div>
    </Row>
  );
}

/** 一条工具调用：MCP 按视图画，其余一行点开看命令、输出和改动 */
export const ToolRow = memo(function ToolRow({
  tool,
  sessionId,
  root,
}: {
  tool: ToolItem;
  sessionId: string;
  root: string | undefined;
}) {
  const { t } = useT();
  const [userOpen, setUserOpen] = useState<boolean>();
  const waiting = useContext(WaitingTools).has(tool.id);
  const running = !toolSettled(tool) && !waiting;
  const time = useDuration(tool.start, tool.end, running);
  if (isMcpTool(tool)) return <McpToolRow tool={tool} sessionId={sessionId} root={root} />;
  const Icon = ICONS[tool.toolKind];
  const command = tool.toolKind === "execute";
  const stat = tool.diffs.reduce(
    (s, d) => {
      const x = statOf(d);
      return { added: s.added + x.added, removed: s.removed + x.removed };
    },
    { added: 0, removed: 0 },
  );
  const title = stripRoot((command && tool.input) || tool.title, root) || t("chat:tool.untitled");
  const extra = tool.paths.filter((p) => !tool.diffs.some((d) => d.path === p));
  const singleDiff = tool.diffs.length === 1 && !command ? tool.diffs[0]?.path : undefined;
  const failed = tool.status === "failed" || (tool.exit !== undefined && tool.exit !== 0);
  // 照 AI Elements 的 Terminal：命令跑着、已经有输出时自己展开，看得到输出在走；跑完收回去，主人点过就听主人的
  const open = userOpen ?? (command && running && tool.output.length > 0);
  return (
    <Row
      icon={<Icon className="size-3.5 shrink-0 opacity-70" aria-hidden />}
      title={singleDiff ? relPath(singleDiff, root) : title}
      filePath={singleDiff}
      mono={command || singleDiff !== undefined}
      meta={
        <>
          <Stat {...stat} />
          {tool.exit !== undefined && tool.exit !== 0 ? (
            <span className="shrink-0 font-mono text-caption text-destructive">
              {t("chat:tool.exit", { code: tool.exit })}
            </span>
          ) : null}
          {waiting ? (
            <span className="shrink-0 text-caption font-medium text-primary">{t("chat:tool.waiting")}</span>
          ) : (
            <>
              {time ? <span className="shrink-0 text-caption tabular-nums opacity-70">{time}</span> : null}
              <ToolStatusIcon tool={tool} />
            </>
          )}
        </>
      }
      open={open}
      status={running ? "running" : failed ? "error" : undefined}
      onToggle={() => setUserOpen(!open)}
    >
      <div className="mt-1 mb-2 ml-[7px] flex flex-col gap-1.5 border-l border-border pl-4">
        {command && tool.input ? (
          // 命令：头上是命令（复制钮复制命令），下面是输出，带颜色控制符的按终端上色
          <CodeView
            title={`$ ${tool.input}`}
            code={tool.output}
            lang={langOfOutput(tool.output)}
            copyText={tool.input}
            copyLabel={t("chat:tool.copy")}
            wrap
            variant={failed ? "destructive" : "default"}
            contentClassName={cn("max-h-64", !tool.output && "hidden")}
          />
        ) : null}
        {!command && tool.input ? (
          <CodeView
            code={tool.input}
            lang={/^\s*[[{]/.test(tool.input) ? "json" : "text"}
            wrap
            copyLabel={t("chat:tool.copy")}
          />
        ) : null}
        {!command && !singleDiff && tool.output ? (
          <CodeView code={tool.output} lang={langOfOutput(tool.output)} wrap contentClassName="max-h-64" />
        ) : null}
        {singleDiff && tool.diffs[0] ? (
          // 只改了一个文件：行头已经是这个文件，点开直接看改动，不再套一层
          open ? (
            <DiffView old={tool.diffs[0].old} neu={tool.diffs[0].new} path={tool.diffs[0].path} />
          ) : null
        ) : (
          tool.diffs.map((d, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 同一个文件可能改两次，位置就是身份
            <Diff key={i} diff={d} root={root} />
          ))
        )}
        {extra.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {extra.map((p) => {
              const label = relPath(p, root);
              return (
                <FileRef
                  key={p}
                  raw={p}
                  mode="link"
                  variant="chip"
                  fallback={
                    <span className="max-w-full truncate rounded-sm bg-secondary/60 px-1.5 py-0.5 font-mono text-caption select-text">
                      {label}
                    </span>
                  }
                >
                  {label}
                </FileRef>
              );
            })}
          </div>
        ) : null}
        {!tool.input && !tool.output && tool.diffs.length === 0 && extra.length === 0 ? (
          <span className="text-caption text-muted-foreground">{t("chat:tool.noDetail")}</span>
        ) : null}
      </div>
    </Row>
  );
});

/** 一组不含回执的连续工具调用：1 条单行，≥2 条收成一组 */
function ToolGroup({ tools, sessionId, root }: { tools: ToolItem[]; sessionId: string; root: string | undefined }) {
  const { t } = useT();
  const [userOpen, setUserOpen] = useState<boolean>();
  const only = tools.length === 1 ? tools[0] : undefined;
  if (only) return <ToolRow tool={only} sessionId={sessionId} root={root} />;
  const s = toolsSummary(tools);
  const Icon = GROUP_ICONS[s.label];
  // 照 AI Elements 的 Chain of Thought：这一组还在跑时摊开，一步步冒出来看得见；跑完收成一行摘要，主人点过就听主人的
  const open = userOpen ?? s.current !== undefined;
  return (
    <Row
      data-tool-group
      icon={<Icon className="size-3.5 shrink-0 opacity-70" aria-hidden />}
      title={
        <>
          {t(`chat:tool.group.${s.label}`, { count: s.count })}
          {s.current ? (
            <span className="opacity-70">
              {" · "}
              {t("chat:tool.now", {
                what: toolDisplayTitle(s.current, pickView(s.current), root, t("chat:tool.untitled")),
              })}
            </span>
          ) : null}
        </>
      }
      meta={
        <>
          <Stat added={s.added} removed={s.removed} />
          {s.failed > 0 ? (
            <span className="shrink-0 text-caption text-destructive">{t("chat:tool.failed", { count: s.failed })}</span>
          ) : null}
          {s.current ? <LoaderCircle className="size-3.5 shrink-0 animate-spin" aria-hidden /> : null}
        </>
      }
      open={open}
      status={s.current !== undefined ? "running" : s.failed > 0 ? "error" : undefined}
      onToggle={() => setUserOpen(!open)}
    >
      <div className="mt-0.5 mb-1 ml-[7px] border-l border-border pl-3">
        {tools.map((tool) => (
          <ToolRow key={tool.id} tool={tool} sessionId={sessionId} root={root} />
        ))}
      </div>
    </Row>
  );
}

/** 连着的几条工具调用：回执单独露出（行上按钮不用点开），其余一条单行、两条以上收成一组 */
export const ToolsItem = memo(function ToolsItem({
  tools,
  sessionId,
  root,
}: {
  tools: ToolItem[];
  sessionId: string;
  root: string | undefined;
}) {
  const segments = splitToolSegments(tools);
  if (segments.length === 0) return null;
  if (segments.length === 1) {
    const only = segments[0];
    if (!only) return null;
    return only.kind === "receipt" ? (
      <McpToolRow tool={only.tool} sessionId={sessionId} root={root} />
    ) : (
      <ToolGroup tools={only.tools} sessionId={sessionId} root={root} />
    );
  }
  return (
    <div className="flex flex-col gap-1">
      {segments.map((seg) =>
        seg.kind === "receipt" ? (
          <McpToolRow key={seg.tool.id} tool={seg.tool} sessionId={sessionId} root={root} />
        ) : (
          <ToolGroup key={seg.tools[0]?.id ?? "group"} tools={seg.tools} sessionId={sessionId} root={root} />
        ),
      )}
    </div>
  );
});
