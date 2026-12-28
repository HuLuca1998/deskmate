import { ArrowUp, ChevronDown, SlidersHorizontal, Square } from "lucide-react";
import { type ClipboardEvent, type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group";
import { cn } from "@/lib/utils";
import { type Attachment, isLongPaste } from "../../../../server/src/contract/chat/attachments.ts";
import type { ConfigOption, Usage } from "../../../../server/src/contract/chat/views.ts";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { AttachmentTray } from "./attach/cards.tsx";
import { MentionMirror, MentionPopup, useMention } from "./attach/mention.tsx";
import { isUploading, readyFiles } from "./attach/model.ts";
import { type PlusHandle, PlusMenu } from "./attach/plus-menu.tsx";
import { useAttachments } from "./attach/use-attachments.ts";
import { configPills, configWords, percent, tokens } from "./chat-panels.ts";
import { onComposerRef } from "./composer-bus.ts";
import { Choices, type QueuedMessage, QueueList } from "./composer-parts.tsx";
import { ContextMeter } from "./context-meter.tsx";
import { type Draft, loadDraft, saveDraft, withQueued } from "./drafts.ts";

/**
 * 底部输入区：输入框一直能打字（这一轮跑着也能先写下一句），回车发出、Shift+回车换行、输入法选字时的回车不算；
 * 跑着时发送键换成停止。agent 还在起进程、这一轮还在跑、等你点头时按回车，这句排进框上方的队列（AI Elements 的 Queue），
 * 这一轮跑完依次发出；排着的能拿回框里改、能删（找茬 C03），一轮在跑时还能「引导」：不等了，当场送进这一轮（product.md 第 156 条）。
 * 框里底下一排是模型、模式这些配置项、上下文用量和发送。
 * 输入框随内容长高用 CSS 的 field-sizing，不在脚本里量高度。
 */
/** 外面往输入框里放东西：一段话（空对话的建议、放回输入框改）带着它的附件；拖进来的文件 */
export interface ComposerHandle {
  fill(text: string, files?: readonly Attachment[]): void;
  drop(files: File[], folders: string[]): void;
  /** 接在已经写着的后面，不盖掉 */
  append(text: string): void;
}

const FIELD = "px-4 pt-3.5 pb-1 text-read leading-[1.6]";

/** 下一帧把焦点放进输入框、光标放到 pos（放进去的字下一帧才在框里） */
function focusAt(el: HTMLTextAreaElement | null, pos: number) {
  requestAnimationFrame(() => {
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(pos, pos);
  });
}

export function Composer({
  handle,
  sessionId,
  active,
  agent,
  running,
  ready,
  recordOpen,
  turnFailed,
  config,
  usage,
  compactAt,
  onCompactAt,
  onSend,
  onSteer,
  onCancel,
  onConfig,
}: {
  handle?: Ref<ComposerHandle>;
  sessionId: string;
  /** 这个对话是眼下主人看着的那一栏 */
  active: boolean;
  agent: string;
  running: boolean;
  /** 能发（不在启动、不在发送中） */
  ready: boolean;
  /** 记录里这一轮还没收尾（状态先于记录推到时用它等一等，别抢在「怎么收场的」之前把排着的发出去） */
  recordOpen: boolean;
  /** 上一轮是出错收场的（agent 报错、进程退了）：排着的不再一句句自动发 */
  turnFailed: boolean;
  config: readonly ConfigOption[];
  usage: Usage | undefined;
  /** 用到多少 token 就压缩上下文；没定是 agent 自己决定 */
  compactAt: number | undefined;
  onCompactAt(line: number | null): void;
  onSend(text: string, files: readonly Attachment[]): Promise<boolean>;
  /** 引导：送进正在跑的这一轮；没送成回 false（这句还留在队里） */
  onSteer(text: string, files: readonly Attachment[]): Promise<boolean>;
  onCancel(): void;
  onConfig(id: string, value: string): void;
}) {
  const { t } = useT();
  const words = configWords(t);
  // 草稿按对话存盘：面板被挤出缓存、刷新后都还在（找茬 C08）；传好的附件一起记着（adr-033）
  const [draft] = useState(() => loadDraft(sessionId));
  const [text, setText] = useState(draft.text);
  const att = useAttachments(sessionId, draft.files ?? []);
  const area = useRef<HTMLTextAreaElement>(null);
  const plus = useRef<PlusHandle>(null);
  const mention = useMention(sessionId, text, setText, area);
  // 插件页面（文件树「加到对话」）加来的引用落在这个输入框（adr-033 §8）
  useEffect(() => onComposerRef(sessionId, mention.addRef), [sessionId, mention.addRef]);
  const [scroll, setScroll] = useState(0);
  const focusEnd = (value: string) => focusAt(area.current, value.length);
  useImperativeHandle(
    handle,
    () => ({
      // 框里正写着东西、挂着附件时接在后面，不盖掉；附件并进来（不重复、正在传的不打断）
      fill(value: string, files: readonly Attachment[] = []) {
        const next = typed.current.trim() ? `${typed.current}\n${value}` : value;
        setText(next);
        att.merge(files);
        focusAt(area.current, next.length);
      },
      append(value: string) {
        const next = typed.current.trim() ? `${typed.current}\n${value}` : value;
        setText(next);
        focusAt(area.current, next.length);
      },
      drop(files: File[], folders: string[]) {
        for (const name of folders) att.rejectFolder(name);
        if (files.length) att.add(files);
        area.current?.focus({ preventScroll: true });
      },
    }),
    [att.merge, att.add, att.rejectFolder],
  );
  const files = readyFiles(att.list);
  const [queue, setQueue] = useState<QueuedMessage[]>([]);
  // 框里现在的字、现在排着的：给不随渲染更新的地方（外面调进来的 fill、发完回来的回调）读最新的
  const typed = useRef(text);
  typed.current = text;
  const queued = useRef(queue);
  queued.current = queue;
  // 存下来的草稿带着排队没发的那几句（drafts.ts 的 withQueued）：面板被挤掉、页面刷新后它们回到输入框里
  const latest = useRef<Draft>({ text, files });
  latest.current = withQueued({ text, files }, queue);
  const filesKey = files.map((f) => f.stored ?? f.path).join("|");
  const queueKey = queue.map((q) => q.id).join("|");
  // biome-ignore lint/correctness/useExhaustiveDependencies: 附件按 filesKey、队列按 queueKey 比，数组每次渲染都是新的
  useEffect(() => {
    const id = setTimeout(() => saveDraft(sessionId, latest.current), 300);
    return () => clearTimeout(id);
  }, [sessionId, text, filesKey, queueKey]);
  useEffect(() => () => saveDraft(sessionId, latest.current), [sessionId]);
  // 打开、新建、切到这个对话：焦点直接进输入框，不用再点一下（找茬 C06）。别的输入框、对话框、菜单里正有焦点时不抢。
  useEffect(() => {
    if (!active) return;
    const raf = requestAnimationFrame(() => {
      const el = area.current;
      const now = document.activeElement;
      if (!el || now === el) return;
      const busy =
        now instanceof HTMLElement &&
        now !== document.body &&
        (now.matches("input, textarea, select, [contenteditable='true']") ||
          now.closest("[role='dialog'], [role='menu'], [role='alertdialog'], [data-ask-pending]") !== null);
      if (!busy) el.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [active]);
  const seq = useRef(0);
  // 刚发出去、这一轮「在跑」还没推过来的那一下：这时不算空闲，不然排着的会被当成回合中途发出去
  const [settling, setSettling] = useState(false);
  useEffect(() => {
    if (running) setSettling(false);
  }, [running]);
  useEffect(() => {
    if (!settling) return;
    const id = setTimeout(() => setSettling(false), 1500);
    return () => clearTimeout(id);
  }, [settling]);
  const uploading = isUploading(att.list);
  const has = (text.trim().length > 0 || files.length > 0) && !uploading;
  const free = ready && !running && !settling;
  const can = free && has && queue.length === 0;
  const submit = async (value: string, with_: readonly Attachment[]) => {
    setSettling(true);
    const ok = await onSend(value, with_);
    if (!ok) setSettling(false);
    return ok;
  };
  /** 没发出去的放回框里：字按原来的顺序接在前面，附件并回去（不重复、不打断正在传的） */
  const backToBox = (list: readonly { text: string; files: readonly Attachment[] }[]) => {
    const words = list
      .map((q) => q.text)
      .filter(Boolean)
      .join("\n");
    if (words) setText((now) => (now ? `${words}\n${now}` : words));
    att.merge(
      list.flatMap((q) => q.files),
      true,
    );
  };
  const send = async () => {
    if (!has) return;
    const value = text.trim();
    const sending = files;
    setText("");
    att.replace([]);
    if (!can) {
      setQueue((q) => [...q, { id: ++seq.current, text: value, files: sending }]);
      return;
    }
    if (!(await submit(value, sending))) backToBox([{ text: value, files: sending }]);
  };
  // 空下来了就发排头那句。上一轮是出错收场的、或排头没发出去：整队按原来的顺序放回框里，不再一句句自己发
  // （agent 掉了登录、断了网时，一句句发出去只会一句句都出错；后面的越过没发成的排头先发，顺序就乱了）
  // biome-ignore lint/correctness/useExhaustiveDependencies: submit、backToBox 每次渲染都是新的，只按空闲、收场和队列变化触发
  useEffect(() => {
    const head = queue[0];
    if (!free || recordOpen || !head) return;
    if (turnFailed) {
      setQueue([]);
      backToBox(queue);
      return;
    }
    setQueue((q) => q.slice(1));
    void submit(head.text, head.files).then((ok) => {
      if (ok) return;
      const rest = queued.current;
      setQueue([]);
      backToBox([head, ...rest]);
    });
  }, [free, recordOpen, turnFailed, queue]);
  /**
   * 停止这一轮：排着队的话不跟着发出去。主人点停是要刹车，这一轮一停、排头那句立刻作为新一轮发出去正好相反；
   * 排着的都放回框里（字按顺序接上，附件并在一起），发不发由主人再定
   */
  const stop = () => {
    if (queue.length > 0) {
      setQueue([]);
      backToBox(queue);
    }
    onCancel();
  };
  const takeBack = (id: number) => {
    const q = queue.find((x) => x.id === id);
    if (!q) return;
    setQueue((all) => all.filter((x) => x.id !== id));
    setText((now) => (now ? `${now}\n${q.text}` : q.text));
    att.merge(q.files);
    area.current?.focus();
  };
  /** 引导：这句先离队，当场送进这一轮；没送成放回原来的位置（编号是递增的），等这一轮跑完照常发 */
  const steer = async (id: number) => {
    const q = queue.find((x) => x.id === id);
    if (!q) return;
    setQueue((all) => all.filter((x) => x.id !== id));
    if (!(await onSteer(q.text, q.files))) setQueue((all) => [...all, q].sort((a, b) => a.id - b.id));
  };
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = [...e.clipboardData.files];
    if (pasted.length) {
      e.preventDefault();
      att.add(pasted, true);
      return;
    }
    const plain = e.clipboardData.getData("text/plain");
    if (isLongPaste(plain)) {
      e.preventDefault();
      att.addText(plain);
    }
  };
  const pct = usage ? percent(usage.used, usage.size) : 0;
  const usageLabel = usage
    ? t("chat:composer.usage", { used: tokens(usage.used), size: tokens(usage.size), percent: pct })
    : "";
  const pills = configPills(config, words);
  const extras = pills.filter((p) => p.extra);
  const sendLabel = uploading ? t("chat:attach.waitUpload") : t("chat:composer.send");
  return (
    <div className="shrink-0 px-4 pb-4">
      <div className="relative z-10 mx-auto w-full max-w-[760px]">
        {queue.length > 0 ? (
          <QueueList
            queue={queue}
            onEdit={takeBack}
            onSteer={running && ready ? steer : undefined}
            onRemove={(id) => setQueue((all) => all.filter((x) => x.id !== id))}
          />
        ) : null}
        {mention.open ? (
          <MentionPopup
            list={mention.list}
            index={mention.index}
            loading={mention.loading}
            onHover={mention.setIndex}
            onPick={mention.pick}
          />
        ) : null}
        {/* 一整块：上面打字，下面一排是模型、模式这些配置、上下文用量和发送（AI Elements 的 Prompt Input，product.md 第 142 条） */}
        <InputGroup data-composer="" className="overflow-hidden">
          {att.list.length > 0 ? (
            <AttachmentTray
              sessionId={sessionId}
              list={att.list}
              onRemove={att.remove}
              onPutBack={(key, value) => {
                att.remove(key);
                setText((now) => (now ? `${now}\n${value}` : value));
                focusEnd(text ? `${text}\n${value}` : value);
              }}
            />
          ) : null}
          <div className="relative w-full min-w-0">
            <MentionMirror text={text} picked={mention.picked} scroll={scroll} className={FIELD} />
            <InputGroupTextarea
              ref={area}
              rows={1}
              enterKeyHint="send"
              value={text}
              placeholder={t("chat:composer.placeholder", { agent })}
              aria-label={t("chat:composer.placeholder", { agent })}
              onChange={(e) => {
                setText(e.currentTarget.value);
                mention.track(e.currentTarget);
              }}
              onSelect={(e) => mention.track(e.currentTarget)}
              onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
              onPaste={onPaste}
              onKeyDown={(e) => {
                if (mention.onKeyDown(e)) return e.preventDefault();
                if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "u") {
                  e.preventDefault();
                  return plus.current?.pickFiles();
                }
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
                e.preventDefault();
                void send();
              }}
              className={cn(
                "relative max-h-56 min-h-[52px] select-text [field-sizing:content] placeholder:text-placeholder",
                FIELD,
              )}
            />
          </div>
          <InputGroupAddon align="block-end" className="gap-1 px-2 pb-2">
            <PlusMenu
              handle={plus}
              onFiles={(picked) => att.add(picked)}
              onFolder={att.addFolder}
              onMention={mention.start}
            />
            {/* 窄的时候（旁边开着视图）先收起「推理强度」这类前缀，再把长名字截成省略号，每一项都点得到；还放不下才横着滑 */}
            <div
              data-composer-pills=""
              className="@container/pills flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none]"
            >
              {pills
                .filter((p) => !p.extra)
                .map(({ option, label, prefix }) => (
                  <DropdownMenu key={option.id}>
                    <Tip label={words.name(option)}>
                      <DropdownMenuTrigger
                        disabled={option.choices.length === 0}
                        aria-label={words.name(option)}
                        className="dm-press flex h-7 max-w-52 min-w-11 items-center gap-1 rounded-full px-2.5 @max-xs/pills:px-2 text-xs font-normal text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[popup-open]:bg-secondary data-[popup-open]:text-foreground"
                      >
                        {prefix ? <span className="shrink-0 opacity-70 @max-xs/pills:hidden">{prefix}</span> : null}
                        <span className="truncate text-foreground/85">{label}</span>
                        <ChevronDown className="size-3 shrink-0 opacity-55" aria-hidden />
                      </DropdownMenuTrigger>
                    </Tip>
                    <DropdownMenuContent
                      side="top"
                      align="start"
                      sideOffset={8}
                      className="max-w-80 min-w-56 rounded-xl p-1.5"
                    >
                      <DropdownMenuGroup>
                        <DropdownMenuLabel className="px-2 pt-1 pb-1.5 text-caption font-medium text-muted-foreground">
                          {words.name(option)}
                        </DropdownMenuLabel>
                        <Choices option={option} words={words} onConfig={onConfig} />
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ))}
              {extras.length > 0 ? (
                <DropdownMenu>
                  <Tip label={t("chat:config.more")}>
                    <DropdownMenuTrigger
                      aria-label={t("chat:config.more")}
                      className="dm-press flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[popup-open]:bg-secondary data-[popup-open]:text-foreground"
                    >
                      <SlidersHorizontal className="size-3.5" aria-hidden />
                    </DropdownMenuTrigger>
                  </Tip>
                  <DropdownMenuContent side="top" align="start" sideOffset={8} className="min-w-60 rounded-xl p-1.5">
                    {extras.map(({ option }) => (
                      <DropdownMenuSub key={option.id}>
                        <DropdownMenuSubTrigger
                          disabled={option.choices.length === 0}
                          className="gap-3 rounded-lg py-1.5"
                        >
                          <span className="min-w-0 flex-1 truncate text-body">{words.name(option)}</span>
                          <span className="max-w-32 shrink-0 truncate text-caption text-muted-foreground">
                            {words.value(option, option.value)}
                          </span>
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent className="max-w-80 min-w-56 rounded-xl p-1.5">
                          <Choices option={option} words={words} onConfig={onConfig} />
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
            {usage ? (
              <ContextMeter
                used={usage.used}
                size={usage.size}
                label={usageLabel}
                compactAt={compactAt}
                canCompact={ready && !running}
                onCompactAt={onCompactAt}
                onCompact={() => void onSend("/compact", [])}
              />
            ) : null}
            {running ? (
              <Tip label={t("chat:composer.stop")}>
                <InputGroupButton
                  variant="secondary"
                  size="icon-sm"
                  aria-label={t("chat:composer.stop")}
                  onClick={stop}
                  className="dm-press rounded-full"
                >
                  <Square className="size-3 fill-current" />
                </InputGroupButton>
              </Tip>
            ) : (
              <Tip label={sendLabel} shortcut="⏎">
                <InputGroupButton
                  variant="default"
                  size="icon-sm"
                  aria-label={sendLabel}
                  disabled={!has}
                  onClick={() => {
                    void send();
                    area.current?.focus();
                  }}
                  className="dm-press rounded-full disabled:opacity-35"
                >
                  <ArrowUp className="size-4" />
                </InputGroupButton>
              </Tip>
            )}
          </InputGroupAddon>
        </InputGroup>
      </div>
    </div>
  );
}
