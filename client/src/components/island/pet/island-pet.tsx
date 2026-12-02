import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { type IslandLayout, restRadius } from "../../../../../server/src/contract/island.ts";
import { EMPTY_PET_PRESENTATION, type PetMood } from "../../../../../server/src/contract/pet.ts";
import type { PetSkinId } from "../../../../../server/src/contract/settings.ts";
import { getPetState, triggerPetAction } from "../../../api/pet.ts";
import { useT } from "../../../i18n/use-t.ts";
import { qk } from "../../../lib/query-keys.ts";
import { PET_STATES } from "./markup.ts";
import { ensurePetStyles } from "./pet-styles.ts";
import { createPetRoam, type PetRoam } from "./roam.ts";

const MOOD_DOT: Record<PetMood, string> = {
  info: "bg-primary",
  ok: "bg-ok",
  warn: "bg-warn",
  danger: "bg-destructive",
};

/**
 * 灵动岛顶栏上的宠物舞台（product.md 第 54、55、76、79 条，docs/adr-013）：
 * 既支持平时自由漫游、跨坐岛下沿双脚悬空轻摆，也实时响应插件经 ctx.pet 推来的持续活动与瞬时反应；
 * 仅在通知/决策等携带气泡文案时在岛沿轻浮一枚玻璃胶囊气泡，点一下可直达对应插件面板或桌面卡片。
 */
export function IslandPet({ layout, open, skin }: { layout: IslandLayout; open: boolean; skin: PetSkinId }) {
  const { t } = useT();
  const stageRef = useRef<HTMLDivElement>(null);
  const roamRef = useRef<PetRoam | undefined>(undefined);
  const { data: presentation = EMPTY_PET_PRESENTATION } = useQuery({
    queryKey: qk.pet,
    queryFn: getPetState,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const h = layout.rest.height;
  const petSize = Math.max(18, Math.min(28, Math.round(h * 0.78)));
  const activeRect = open ? layout.panel : layout.rest;
  const label = t(`settings:island.petSkin.${skin}`);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 宠物只在换皮肤或尺寸档位时重建，不随开合重造
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    ensurePetStyles();
    const roam = createPetRoam(stage, { size: petSize, skin, label });
    roamRef.current = roam;
    roam.applyPresentation(presentation);
    return () => {
      roam.destroy();
      roamRef.current = undefined;
    };
  }, [skin, petSize]);

  useEffect(() => {
    const roam = roamRef.current;
    if (!roam) return;
    const width = activeRect.width;
    const cam = layout.camera;
    roam.setExpanded(open);
    roam.setBounds({
      width,
      camera: cam > 0 ? { x: (width - cam) / 2, width: cam } : null,
      corner: Math.max(14, restRadius(h) + 4),
    });
    roam.notice(open);
  }, [activeRect.width, h, layout.camera, open]);

  useEffect(() => {
    roamRef.current?.applyPresentation(presentation);
  }, [presentation]);

  const bubbleSource = presentation.reaction?.bubble
    ? {
        text: presentation.reaction.bubble,
        mood: presentation.reaction.mood,
        plugin: presentation.reaction.plugin,
        action: presentation.reaction.action,
      }
    : presentation.activity?.bubble
      ? {
          text: presentation.activity.bubble,
          mood: (presentation.activity.state === "waiting"
            ? "warn"
            : presentation.activity.state === "error"
              ? "danger"
              : "info") as PetMood,
          plugin: presentation.activity.plugin,
          action: presentation.activity.action,
        }
      : undefined;

  const fireAction = () => {
    if (!bubbleSource?.action) return;
    void triggerPetAction(bubbleSource.plugin, bubbleSource.action).catch(() => {});
  };

  return (
    <>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: 点击宠物触发决策跳转或戳一戳互动，无焦点干扰岛操作 */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: 灵动岛覆盖层不抢键盘焦点（docs/rules/05-electron.md §2） */}
      <div
        ref={stageRef}
        className="pointer-events-auto absolute top-0 overflow-visible"
        style={{
          left: activeRect.x,
          width: activeRect.width,
          height: h,
        }}
        onClick={(event) => {
          if (!(event.target instanceof Element) || !event.target.closest(".pet")) return;
          event.stopPropagation();
          if (bubbleSource?.action) {
            fireAction();
            roamRef.current?.poke();
            return;
          }
          const roam = roamRef.current;
          if (!roam) return;
          if (!presentation.activity) {
            const next = PET_STATES[(PET_STATES.indexOf(roam.state) + 1) % PET_STATES.length] ?? "idle";
            roam.setState(next);
          }
          roam.poke();
        }}
      />
      {bubbleSource ? (
        <button
          type="button"
          tabIndex={-1}
          disabled={!bubbleSource.action}
          onClick={(event) => {
            event.stopPropagation();
            fireAction();
          }}
          className={cn(
            "absolute z-20 flex max-w-[184px] -translate-x-1/2 animate-[dm-pop-in_var(--dur-2)_var(--ease-pop)_backwards] items-center gap-1.5 rounded-full bg-notch/92 px-2.5 py-1 text-[11px] leading-none font-medium text-notch-foreground shadow-tile ring-1 ring-notch-foreground/15 backdrop-blur-md transition-transform duration-(--dur-1) motion-reduce:animate-none",
            bubbleSource.action
              ? "pointer-events-auto cursor-pointer hover:scale-[1.03] active:scale-[0.96]"
              : "pointer-events-none",
          )}
          style={{
            left: activeRect.x + activeRect.width / 2,
            top: open ? Math.max(4, (h - 22) / 2) : h + 6,
          }}
        >
          <i aria-hidden className={cn("size-1.5 shrink-0 rounded-full", MOOD_DOT[bubbleSource.mood])} />
          <span className="truncate">{bubbleSource.text}</span>
        </button>
      ) : null}
    </>
  );
}
