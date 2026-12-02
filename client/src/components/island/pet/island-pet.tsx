import { useEffect, useRef } from "react";
import { type IslandLayout, restRadius } from "../../../../../server/src/contract/island.ts";
import type { PetSkinId } from "../../../../../server/src/contract/settings.ts";
import { useT } from "../../../i18n/use-t.ts";
import { PET_STATES } from "./markup.ts";
import { ensurePetStyles } from "./pet-styles.ts";
import { createPetRoam, type PetRoam } from "./roam.ts";

/**
 * 灵动岛顶栏上的宠物舞台（product.md 第 54、55、76 条）：
 * 收起时整条岛（含刘海两翼）是活动区，可坐岛边垂腿晃；展开时自动站起并避让左右两侧按钮。
 * 点宠物一下戳一戳并顺次切演示状态；关闭宠物设置时彻底卸载不占任何资源。
 */
export function IslandPet({ layout, open, skin }: { layout: IslandLayout; open: boolean; skin: PetSkinId }) {
  const { t } = useT();
  const stageRef = useRef<HTMLDivElement>(null);
  const roamRef = useRef<PetRoam | undefined>(undefined);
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

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 点击宠物触发戳一戳互动，无焦点干扰岛操作
    // biome-ignore lint/a11y/useKeyWithClickEvents: 灵动岛覆盖层不抢键盘焦点（docs/rules/05-electron.md §2）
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
        const roam = roamRef.current;
        if (!roam) return;
        const next = PET_STATES[(PET_STATES.indexOf(roam.state) + 1) % PET_STATES.length] ?? "idle";
        roam.setState(next);
        roam.poke();
      }}
    />
  );
}
