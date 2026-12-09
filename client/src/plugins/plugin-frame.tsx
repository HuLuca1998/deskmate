import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { usePlugins } from "../hooks/use-plugins.ts";
import { pinWidth } from "../lib/layout-motion.ts";
import { listenOpen, type OpenDelivery, openOutbox } from "./open-bus.ts";

/**
 * 插件自带的页面（docs/adr-009-外来插件与热安装.md §5）：带 sandbox 的 iframe，来源是 deskmate-plugin://<插件>/。
 * 页面和客户端之间只有 postMessage 一条线：这里往里发主题（颜色变量、深浅、语言）；
 * 面板里的页面还会收到「打开」的目标（{type:"deskmate:open"}，adr-022 §3）。
 * 收的只有一种——这个 iframe 自己、从插件的来源发来的 {type:"deskmate:ready"}（sdk 开始听主题之后发），收到就发一次主题。
 * 外框、插件名由用的地方画（组件格、面板、设置），插件的页面就假装不成 app 自己的界面。
 */

/** 插件 sdk 认的主题消息（server/src/plugins/sdk-runtime.ts 的 readTheme：只认父页面发的、变量名 --xxx、值不太长） */
export interface ThemeMessage {
  type: "deskmate:theme";
  scheme: "light" | "dark";
  locale: string;
  vars: Record<string, string>;
}

/** 动效的变量（docs/rules/08-motion.md §3）：插件页面也按这几档动 */
const MOTION_VARS = [
  "--dur-1",
  "--dur-2",
  "--dur-3",
  "--dur-4",
  "--dur-5",
  "--ease-out-soft",
  "--ease-pop",
  "--ease-move",
];

/** 现在套在 <html> 上的主题变量（hooks/use-look.ts 写的那一套） */
export function currentTheme(locale: string): ThemeMessage {
  const html = document.documentElement;
  const vars: Record<string, string> = {};
  for (let i = 0; i < html.style.length; i++) {
    const name = html.style.item(i);
    const value = html.style.getPropertyValue(name).trim();
    // sdk 不收太长的值（带光晕的窗口底是一长串渐变）：发了也白发
    if (name.startsWith("--") && value.length < 200) vars[name] = value;
  }
  // 动效的几档时长、曲线在样式表里（index.css 的 :root），不在行内：照名字读出来一起带过去，插件页面用同名变量
  const computed = getComputedStyle(html);
  for (const name of MOTION_VARS) {
    const value = computed.getPropertyValue(name).trim();
    if (value && value.length < 200) vars[name] = value;
  }
  return { type: "deskmate:theme", scheme: html.classList.contains("dark") ? "dark" : "light", locale, vars };
}

interface FrameProps {
  plugin: string;
  /** 页面地址：一律由 contract 的 pageUrl 拼（带上清单的 ui 目录） */
  src: string;
  /** 无障碍的名字：插件名或菜单项名 */
  title: string;
  className?: string;
  cells?: { w: number; h: number };
  mode?: "card" | "expanded";
  /** 加载好以后怎么出现：fade 淡入（面板、设置页、页面组件），rise 淡入并上移（桌面卡片） */
  enter?: "fade" | "rise";
  /**
   * 这个页面收不收「打开」的目标：给的是 open-bus 里认它的名字（所在面板的 id）。
   * 只有菜单面板给；组件、桌面卡片、设置页不收。
   */
  openKey?: string;
  /** 加载状态变化通知（供会话工作台画加载中/失败态） */
  onLoadChange?(state: "loading" | "ready" | "error"): void;
}

/** 插件的页面。插件更新了地址不变，iframe 不会自己重新加载：按装的提交号换一个新的，跑的就是新代码 */
export function PluginFrame(props: FrameProps) {
  const { plugins } = usePlugins();
  const commit = plugins.find((p) => p.manifest.id === props.plugin)?.commit ?? "";
  // 地址后面带上提交号：同一个地址再次加载时 Chromium 会给出更新前的那份页面（no-store 也挡不住，
  // 2026-12-01 实测：更新后重建 iframe 仍是旧页面，换个查询串就是新的）。主进程按路径发文件，不看查询串
  const versioned = commit ? `${props.src}${props.src.includes("?") ? "&" : "?"}v=${commit.slice(0, 12)}` : props.src;
  return <Frame key={commit} {...props} src={versioned} />;
}

function Frame({ plugin, src, title, className, enter = "fade", cells, mode, openKey, onLoadChange }: FrameProps) {
  const ref = useRef<HTMLIFrameElement>(null);
  const readySource = useRef<string | undefined>(undefined);
  // 加载好之前是空底：先藏着，load 以后再出现，不硬切（Fable 5.2 第二轮审查第 11 条）
  const [shown, setShown] = useState(false);
  const onLoadChangeRef = useRef(onLoadChange);
  onLoadChangeRef.current = onLoadChange;
  const { i18n } = useTranslation();

  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    if (readySource.current !== src) {
      setShown(false);
      onLoadChangeRef.current?.("loading");
    }
    // 只发给这个插件的来源：页面要是被跳到了别处，主题也不往那里发
    const origin = `deskmate-plugin://${plugin}`;
    let pending = 0;
    /** 页面报过 ready 才发：之前 iframe 里还是空白页（来源是 file://），发了浏览器也会丢掉并报警告 */
    let ready = readySource.current === src;
    let intersecting = false;
    let lastVisible: boolean | undefined;
    let lastFrame = "";
    let framePending = 0;
    const postVisibility = () => {
      if (!ready) return;
      const visible = document.visibilityState === "visible" && intersecting;
      if (visible === lastVisible) return;
      lastVisible = visible;
      frame.contentWindow?.postMessage({ type: "deskmate:visibility", visible }, origin);
    };
    const postFrame = () => {
      if (!ready) return;
      cancelAnimationFrame(framePending);
      framePending = requestAnimationFrame(() => {
        const rect = frame.getBoundingClientRect();
        const message = {
          type: "deskmate:frame",
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          ...(cells ? { cells } : {}),
          ...(mode ? { mode } : {}),
        };
        const value = JSON.stringify(message);
        if (value === lastFrame) return;
        lastFrame = value;
        frame.contentWindow?.postMessage(message, origin);
      });
    };
    const intersection = new IntersectionObserver(
      (entries) => {
        intersecting = entries.some((entry) => entry.isIntersecting);
        postVisibility();
      },
      { threshold: 0 },
    );
    intersection.observe(frame);
    const resize = new ResizeObserver(postFrame);
    resize.observe(frame);
    document.addEventListener("visibilitychange", postVisibility);
    postFrame();
    const post = () => {
      if (!ready) return;
      cancelAnimationFrame(pending);
      // 换主题时 <html> 的变量一次写好几十个，攒到下一帧发一次
      pending = requestAnimationFrame(() => frame.contentWindow?.postMessage(currentTheme(i18n.language), origin));
    };
    // sdk 先挂上听主题的监听，再给父页面发 ready（server/src/plugins/sdk-runtime.ts）：收到 ready 再发，一次就到。
    // 以前是加载后盲发几次碰运气（2026-12-01 实测：设置页的那一次没收到）
    // 「打开」的目标：页面报过 ready 才发，之前到的留最后一个。
    // follow（agent 顺带碰到的）只给露着的页面：藏在别的页签后面时不为它重画
    // 发出去的等页面回「收到」；没回的在页面下次报 ready 时补发（面板挪组时 iframe 会重载，open-bus.ts 的 openOutbox）
    const outbox = openOutbox((delivery) =>
      frame.contentWindow?.postMessage({ type: "deskmate:open", ...delivery }, origin),
    );
    if (ready) outbox.ready();
    const postOpen = (delivery: OpenDelivery) => {
      if (delivery.source === "follow" && !(ready && intersecting && document.visibilityState === "visible")) return;
      outbox.send(delivery);
    };
    const offOpen = openKey ? listenOpen(openKey, postOpen) : undefined;
    const onReady = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow || event.origin !== origin) return;
      const data = event.data as { type?: unknown } | null;
      if (data?.type === "deskmate:opened") return outbox.received();
      if (data?.type !== "deskmate:ready") return;
      ready = true;
      readySource.current = src;
      lastVisible = undefined;
      lastFrame = "";
      post();
      postVisibility();
      postFrame();
      outbox.ready();
    };
    window.addEventListener("message", onReady);
    const watch = new MutationObserver(post);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class"] });
    i18n.on("languageChanged", post);
    return () => {
      cancelAnimationFrame(pending);
      cancelAnimationFrame(framePending);
      intersection.disconnect();
      resize.disconnect();
      document.removeEventListener("visibilitychange", postVisibility);
      window.removeEventListener("message", onReady);
      offOpen?.();
      watch.disconnect();
      i18n.off("languageChanged", post);
    };
  }, [plugin, src, i18n, cells, mode, openKey]);

  // 菜单换档时版面每一帧都在变宽变窄：先把插件页面的宽度钉成起止两个宽度里大的那个、外面裁掉，
  // 到位后放开，插件页面只在最后重排一次（不钉时换档掉 4～7 帧到 27ms，审查实测）
  useEffect(() => {
    const frame = ref.current;
    return frame ? pinWidth(frame, frame.parentElement) : undefined;
  }, []);

  return (
    <iframe
      ref={ref}
      src={src}
      title={title}
      // allow-same-origin 让页面在自己的来源 deskmate-plugin://<插件> 下（调 __api、读自己的文件要它）；
      // 和父页面不同源，碰不到客户端（adr-009 补记实测）。不给 allow-popups、allow-top-navigation
      sandbox="allow-scripts allow-same-origin"
      // 和插件页面的深浅不一致时 Chromium 会给 iframe 铺一层不透明的底：一律按 normal，底由插件自己用变量画
      style={{ colorScheme: "normal" }}
      onLoad={() => {
        setShown(true);
        onLoadChangeRef.current?.("ready");
      }}
      onError={() => onLoadChangeRef.current?.("error")}
      data-shown={shown}
      className={cn(
        "block size-full border-0 bg-transparent",
        // 只动 opacity、transform（08-motion §1）；时长曲线用统一的动效档，变量没到时用默认值
        "opacity-0 transition-[opacity,transform,translate,scale] [transition-duration:var(--dur-2,200ms)] [transition-timing-function:var(--ease-out-soft,cubic-bezier(0.2,0.8,0.2,1))] data-[shown=true]:opacity-100",
        enter === "rise" && "translate-y-1.5 data-[shown=true]:translate-y-0",
        className,
      )}
    />
  );
}
