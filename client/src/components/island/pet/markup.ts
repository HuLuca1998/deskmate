import type { PetSkinId } from "../../../../../server/src/contract/settings.ts";
import { PET_SKIN_MAP, type PetSkin } from "./skins.ts";

/**
 * 宠物骨架生成（迁自 tmp/design/pet/pet.js）：40×40 画布，底边落在基线 y=33。
 * 所有动画只动 transform / opacity，换眼睛靠几组眼睛互相淡入淡出。
 */

export const PET_STATES = ["idle", "vibing", "working", "waiting", "done", "sleeping", "error"] as const;
export type PetState = (typeof PET_STATES)[number];

const CANVAS = 40;

const DEFAULT_EYES: [[number, number], [number, number]] = [
  [15.5, 22],
  [24.5, 22],
];
const DEFAULT_MOUTH: [number, number] = [20, 26.5];
const DEFAULT_CHEEKS: [number, number][] = [
  [12.4, 26],
  [27.6, 26],
];
const DEFAULT_ANTENNA: [number, number] = [20, 9.4];
const DEFAULT_LEGS: [[number, number], [number, number]] = [
  [16.2, 30.5],
  [23.8, 30.5],
];

const n = (v: number) => +v.toFixed(2);

function leg(cx: number, top: number, side: "l" | "r", w: number, len: number): string {
  const r = n(w / 2);
  return `<g class="pet-leg ${side}"><path class="pet-leg-body" d="M${n(cx - r)} ${top}v${len}a${r} ${r} 0 0 0 ${w} 0V${top}z"/><ellipse class="pet-foot" cx="${cx}" cy="${n(top + len + r * 0.32)}" rx="${n(r * 1.13)}" ry="${n(r * 0.68)}"/></g>`;
}

function arm(x: number, y: number, side: "l" | "r"): string {
  return `<g class="pet-arm ${side}"><path class="pet-arm-body" d="M${x - 1.5} ${y}v4.4a1.5 1.5 0 0 0 3 0V${y}a1.5 1.5 0 0 0-3 0z"/></g>`;
}

function sole(x: number, y: number, side: "l" | "r"): string {
  return `<ellipse class="pet-sole ${side}" cx="${x}" cy="${y}" rx="2.6" ry="1.3"/>`;
}

function eye(cx: number, cy: number, k: number, iris: boolean): string {
  const r = (v: number) => n(v * k);
  const irisPart = iris
    ? `<ellipse class="pet-iris" cx="${cx}" cy="${n(cy + r(0.85))}" rx="${r(1.45)}" ry="${r(1.55)}"/>`
    : "";
  return `<g class="pet-eye"><ellipse cx="${cx}" cy="${cy}" rx="${r(1.9)}" ry="${r(2.6)}"/>${irisPart}<circle class="pet-glint" cx="${n(cx - r(0.62))}" cy="${n(cy - r(1))}" r="${r(0.66)}"/>${iris ? `<circle class="pet-glint" cx="${n(cx + r(0.7))}" cy="${n(cy + r(1.05))}" r="${r(0.32)}"/>` : ""}</g>`;
}

const happy = (cx: number, cy: number, k: number) =>
  `<path d="M${n(cx - 1.9 * k)} ${n(cy + 0.8 * k)}q${n(1.9 * k)} ${n(-2.6 * k)} ${n(3.8 * k)} 0"/>`;
const closed = (cx: number, cy: number, k: number) =>
  `<path d="M${n(cx - 1.9 * k)} ${n(cy + 0.2 * k)}q${n(1.9 * k)} ${n(1.9 * k)} ${n(3.8 * k)} 0"/>`;
const cross = (cx: number, cy: number, k: number) => {
  const a = n(1.3 * k);
  const b = n(2.6 * k);
  return `<path d="M${n(cx - a)} ${n(cy - a)}l${b} ${b}m0-${b}l-${b} ${b}"/>`;
};

function colorStyle(skin: PetSkin): string {
  const c = skin.colors ?? {};
  const pairs: [string, string | undefined][] = [
    ["--pet-body", c.body],
    ["--pet-shade-color", c.shade],
    ["--pet-ink", c.ink],
    ["--pet-cheek-color", c.cheek],
    ["--pet-extra", c.extra],
    ["--pet-iris", c.iris],
    ["--pet-line", c.line],
    ["--pet-paw", c.paw],
    ["--pet-grey", c.grey],
  ];
  return pairs
    .filter((pair): pair is [string, string] => typeof pair[1] === "string")
    .map(([k, v]) => `${k}:${v}`)
    .join(";");
}

export function petMarkup(skinId: PetSkinId, label: string): string {
  const skin = PET_SKIN_MAP[skinId] ?? PET_SKIN_MAP.mochi;
  const layout = skin.layout ?? {};
  const [[lx, ly], [rx, ry]] = layout.eyes ?? DEFAULT_EYES;
  const mouth = layout.mouth === null ? null : (layout.mouth ?? DEFAULT_MOUTH);
  const [ax, ay] = layout.antenna ?? DEFAULT_ANTENNA;
  const light = layout.light ?? null;
  const sprout = layout.sprout
    ? `<path class="pet-leaf" d="M${ax} ${ay - 1.6}c-.7-1.6-2.3-2.4-4-2 .5 1.6 2.1 2.5 4 2z"/><path class="pet-leaf" d="M${ax} ${ay - 2.4}c.8-1.4 2.3-2 3.8-1.5-.6 1.4-2.1 2-3.8 1.5z"/>`
    : "";
  const antenna = light
    ? ""
    : `<g class="pet-antenna"><path class="pet-stalk" d="M${ax} ${ay}${layout.sprout ? "q-.5-2.3.2-4.6" : `V${ay - 4.6}`}"/>${sprout}<circle class="pet-halo" cx="${ax}" cy="${ay - 5.8}" r="3.6"/><circle class="pet-bulb" cx="${ax}" cy="${ay - 5.8}" r="2.05"/></g>`;
  const arms = layout.arms
    ? `<g class="pet-arms">${arm(layout.arms[0][0], layout.arms[0][1], "l")}${arm(layout.arms[1][0], layout.arms[1][1], "r")}</g>`
    : "";
  const soles = layout.feet
    ? `<g class="pet-soles">${sole(layout.feet[0][0], layout.feet[0][1], "l")}${sole(layout.feet[1][0], layout.feet[1][1], "r")}</g>`
    : "";
  const charm = light
    ? `<g class="pet-antenna pet-charm"><circle class="pet-halo" cx="${light[0]}" cy="${light[1]}" r="3"/><circle class="pet-bulb" cx="${light[0]}" cy="${light[1]}" r="1.6"/><circle class="pet-glint" cx="${light[0] - 0.5}" cy="${light[1] - 0.5}" r="0.42"/></g>`
    : "";
  const [[hlx, hly], [hrx, hry]] = layout.legs ?? DEFAULT_LEGS;
  const [lw, ll] = layout.legSize ?? [3.2, 12.2];
  const k = layout.eyeSize ?? 1;
  const iris = Boolean(skin.colors?.iris);
  const cheeks = (layout.cheeks ?? DEFAULT_CHEEKS)
    .map(([x, y]) => `<ellipse class="pet-cheek" cx="${x}" cy="${y}" rx="1.9" ry="1.1"/>`)
    .join("");
  return `<svg class="pet-svg" viewBox="0 0 ${CANVAS} ${CANVAS}" role="img" aria-label="${label}">
  <g class="pet-extras">
    <g class="pet-alert"><rect x="29.4" y="1.2" width="8.2" height="9.6" rx="4.1"/><path d="M33.5 3.4v3.4"/><circle cx="33.5" cy="8.6" r="0.75"/></g>
    <g class="pet-sparkles"><path class="pet-spark a" d="M5 9.5l.9-2.1.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9z"/><path class="pet-spark b" d="M34 14.6l.6-1.4.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6z"/></g>
    <g class="pet-zzz"><text class="z a" x="29" y="12">z</text><text class="z b" x="32.5" y="7">z</text></g>
    <g class="pet-notes">
      <g class="pet-note a"><path d="M7.5 13V6.8l4.4-1.1v5.6"/><circle cx="6.2" cy="13.2" r="1.45"/><circle cx="10.6" cy="11.6" r="1.45"/></g>
      <g class="pet-note b"><path d="M32.4 12.2V7.2l2.8-.7"/><circle cx="31.2" cy="12.4" r="1.35"/></g>
    </g>
    <g class="pet-curious"><text class="q" x="30.5" y="11.2">?</text></g>
  </g>
  <ellipse class="pet-perch-shadow" cx="20" cy="34.2" rx="9.2" ry="1.6"/>
  <g class="pet-hop"><g class="pet-squash">
    <g class="pet-legs">${leg(hlx, hly, "l", lw, ll)}${leg(hrx, hry, "r", lw, ll)}</g>
    ${soles}${arms}<g class="pet-back">${skin.back ?? ""}</g>${antenna}<g class="pet-skin">${skin.body}</g>
    <g class="pet-face">${cheeks}<g class="pet-look">
      <g class="pet-eyes pet-eyes-open">${eye(lx, ly, k, iris)}${eye(rx, ry, k, iris)}</g>
      <g class="pet-eyes pet-eyes-happy">${happy(lx, ly, k)}${happy(rx, ry, k)}</g>
      <g class="pet-eyes pet-eyes-closed">${closed(lx, ly, k)}${closed(rx, ry, k)}</g>
      <g class="pet-eyes pet-eyes-cross">${cross(lx, ly, k)}${cross(rx, ry, k)}</g>
    </g>${mouth ? `<path class="pet-mouth" d="M${mouth[0] - 1.3} ${mouth[1]}q1.3 1 2.6 0"/>` : ""}</g>
    <g class="pet-front">${skin.front ?? ""}</g>${charm}
  </g></g>
</svg>`;
}

export function petWrap(options: { skin: PetSkinId; size: number; state?: PetState; label?: string }): string {
  const skin = PET_SKIN_MAP[options.skin] ?? PET_SKIN_MAP.mochi;
  const state = options.state ?? "idle";
  const tiny = options.size < 20 ? " tiny" : "";
  const style = [`--pet-size:${options.size}px`, colorStyle(skin)].filter(Boolean).join(";");
  return `<span class="pet${tiny}" data-state="${state}" data-skin="${skin.id}" style="${style}">${petMarkup(skin.id, options.label ?? skin.id)}</span>`;
}
