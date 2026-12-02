import type { PetSkinId } from "../../../../../server/src/contract/settings.ts";

/**
 * 灵动岛宠物皮肤（迁自 tmp/design/pet/skins/*.js，docs/rules/11-assets.md §2）：
 * 宠物外观色属于与主题无关的纯装饰配色，集中定义在此一处（docs/rules/07-color.md §2 例外）；
 * 状态灯色（--pet-accent / --pet-ok / --pet-warn / --pet-danger）走主题变量。
 */

export interface PetLayout {
  eyes?: [[number, number], [number, number]];
  mouth?: [number, number] | null;
  cheeks?: [number, number][];
  antenna?: [number, number];
  light?: [number, number];
  sprout?: boolean;
  arms?: [[number, number], [number, number]];
  feet?: [[number, number], [number, number]];
  legs?: [[number, number], [number, number]];
  legSize?: [number, number];
  eyeSize?: number;
}

export interface PetSkin {
  id: PetSkinId;
  body: string;
  back?: string;
  front?: string;
  layout?: PetLayout;
  colors?: Partial<Record<"body" | "shade" | "ink" | "cheek" | "extra" | "iris" | "line" | "paw" | "grey", string>>;
}

const MOCHI_BODY = `<path class="pet-body" d="M8 22C8 13.2 13.2 9 20 9s12 4.2 12 13v5c0 3.7-2.6 6-6.2 6H14.2C10.6 33 8 30.7 8 27z"/>
<path class="pet-shade" d="M8 25.6c0 3.4 2.6 5.6 6.2 5.6h11.6c3.6 0 6.2-2.2 6.2-5.6V27c0 3.7-2.6 6-6.2 6H14.2C10.6 33 8 30.7 8 27z"/>`;

export const PET_SKIN_MAP: Record<PetSkinId, PetSkin> = {
  mochi: {
    id: "mochi",
    body: MOCHI_BODY,
    layout: {
      arms: [
        [9.6, 24.4],
        [30.4, 24.4],
      ],
    },
    colors: { body: "#f5f5fa", shade: "#c9cbdb", ink: "#17181f", cheek: "#ff9fb4" },
  },
  kitten: {
    id: "kitten",
    back: `<path class="pet-ear" d="M9.6 17.5 8.4 7.6c-.1-.9.9-1.5 1.6-.9l6.6 5.4z"/>
<path class="pet-ear" d="M30.4 17.5l1.2-9.9c.1-.9-.9-1.5-1.6-.9l-6.6 5.4z"/>
<path class="pet-ear-inner" d="M10.8 14.6 10.2 9.6l3.6 3z"/>
<path class="pet-ear-inner" d="M29.2 14.6l.6-5-3.6 3z"/>`,
    body: MOCHI_BODY,
    front: `<path class="pet-whisker" d="M5.6 24.6l4.6.6M5.8 27.4l4.4-.6M34.4 24.6l-4.6.6M34.2 27.4l-4.4-.6"/>`,
    layout: { antenna: [20, 9.6] },
    colors: { body: "#ffd9a8", shade: "#e9a866", ink: "#2a1d14", cheek: "#ff8a8a" },
  },
  fluff: {
    id: "fluff",
    back: `<path class="pet-ear" d="M11 15.4c-2.8-1-5.6.2-6.4 3.2-.7 2.8.3 6 2.5 6.9 1.6.6 2.9-.6 3.6-2.6z"/>
<path class="pet-ear" d="M29 15.4c2.8-1 5.6.2 6.4 3.2.7 2.8-.3 6-2.5 6.9-1.6.6-2.9-.6-3.6-2.6z"/>
<path class="pet-ear-inner" d="M9.9 17.4c-1.6-.4-3 .5-3.3 2.2-.3 1.6.4 3.4 1.6 3.8z"/>
<path class="pet-ear-inner" d="M30.1 17.4c1.6-.4 3 .5 3.3 2.2.3 1.6-.4 3.4-1.6 3.8z"/>`,
    body: `<path class="pet-body" d="M9 27A4.2 4.2 0 0 1 9.4 21.2 4.6 4.6 0 0 1 11.6 15.6 4.8 4.8 0 0 1 15.8 11.6 4.6 4.6 0 0 1 20 10.4 4.6 4.6 0 0 1 24.2 11.6 4.8 4.8 0 0 1 28.4 15.6 4.6 4.6 0 0 1 30.6 21.2 4.2 4.2 0 0 1 31 27C31 30.8 28.6 33 25.2 33H14.8C11.4 33 9 30.8 9 27z"/>
<path class="pet-shade" d="M9 25.8c.4 3.2 2.6 5.3 5.8 5.3h10.4c3.2 0 5.4-2.1 5.8-5.3V27c0 3.8-2.4 6-5.8 6H14.8C11.4 33 9 30.8 9 27z"/>
<path class="pet-tuft" d="M18.4 10.9c.3-1.3 1.2-2 1.9-1.6.4-.9 1.6-.9 1.9.2"/>`,
    front: `<path class="pet-scarf" d="M9.4 28.2c3.4 1.4 7 2 10.6 2s7.2-.6 10.6-2l.3 1.9c-3.5 1.5-7.2 2.2-10.9 2.2s-7.4-.7-10.9-2.2z"/>
<path class="pet-scarf" d="M25.3 30.4l1.9-.4 1.1 4.6c.1.5-.2.9-.7 1l-.6.1c-.5.1-.9-.2-1-.7z"/>`,
    colors: { body: "#f4e7d4", shade: "#d9c2a2", ink: "#2b2118", cheek: "#f29a9a", extra: "#d9544a" },
  },
};
