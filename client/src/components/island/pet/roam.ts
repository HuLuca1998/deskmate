import type { PetPosture, PetPresentation } from "../../../../../server/src/contract/pet.ts";
import type { PetSkinId } from "../../../../../server/src/contract/settings.ts";
import { reducedMotion } from "../../../lib/reduced-motion.ts";
import { PET_STATES, type PetState, petWrap } from "./markup.ts";

/**
 * 宠物在灵动岛上的漫游与插件联动引擎（product.md 第 55、76、79 条，docs/adr-013）：
 * 避开 MacBook 摄像头刘海、两翼走动、钻过摄像头、探头、跨坐岛下沿双脚悬空轻摆/踢腿、闲置小睡；
 * 同时接管插件推来的持续活动态（听歌悬空、查词忙碌、等待决策等）与瞬时反应。
 * 全程只动 transform（Web Animations 合成层）与 opacity。
 */

export interface PetBounds {
  width: number;
  camera: { x: number; width: number } | null;
  corner?: number;
}

export interface PetRoam {
  setBounds(bounds: PetBounds): void;
  setState(next: PetState): void;
  applyPresentation(pres: PetPresentation): void;
  readonly state: PetState;
  poke(): void;
  notice(on: boolean): void;
  setExpanded(on: boolean): void;
  destroy(): void;
}

const BODY = 0.6;
const FIDGET_MS = { wave: 1500, stretch: 1600, hop: 620, look: 1800 } as const;
type Fidget = keyof typeof FIDGET_MS;
const FIDGETS = Object.keys(FIDGET_MS) as Fidget[];

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const chance = (p: number) => Math.random() < p;

export function createPetRoam(stage: HTMLElement, options: { size: number; skin: PetSkinId; label?: string }): PetRoam {
  const { size, skin, label } = options;
  const mover = document.createElement("div");
  mover.className = "pet-mover";
  mover.innerHTML = petWrap({ skin, size, state: "idle", ...(label ? { label } : {}) });
  stage.append(mover);
  const pet = mover.firstElementChild as HTMLElement;

  let width = stage.clientWidth || 200;
  let camera: { x: number; width: number } | null = null;
  let state: PetState = "idle";
  let x = 0;
  let walk: Animation | undefined;
  let timer = 0;
  let fidgetTimer = 0;
  let kickTimer = 0;
  let reactTimer = 0;
  let alive = true;
  let idleSince = performance.now();
  let corner = 14;
  let expanded = false;
  let externalActive = false;
  let posture: PetPosture = "roam";
  let lastReactionSeq = 0;

  const minX = () => Math.max(size * 0.25, expanded ? 38 : size * 0.25);
  const maxX = () => Math.max(minX(), width - size - (expanded ? 38 : size * 0.25));

  function hidden(at: number): boolean {
    if (!camera) return false;
    const center = at + size / 2;
    return center > camera.x && center < camera.x + camera.width;
  }

  function wings(): [number, number][] {
    if (!camera) return [[minX(), maxX()]];
    const left: [number, number] = [minX(), camera.x - size * 0.9];
    const right: [number, number] = [camera.x + camera.width - size * 0.1, maxX()];
    const list = [left, right].filter(([a, b]) => b - a > size * 0.45);
    return list.length > 0 ? list : [[minX(), maxX()]];
  }

  function wingOf(at: number): number {
    const list = wings();
    const center = at + size / 2;
    return list.findIndex(([a, b]) => center >= a && center <= b + size);
  }

  function place(at: number): void {
    x = at;
    mover.style.transform = `translateX(${at}px)`;
  }

  function face(dir: 1 | -1): void {
    pet.classList.toggle("face-left", dir < 0);
    pet.classList.toggle("face-right", dir > 0);
  }

  function standUp(): void {
    window.clearTimeout(kickTimer);
    pet.classList.remove("perching", "sitting", "is-kick");
  }

  function spotIn(index: number): number {
    const list = wings();
    const pair = list[Math.max(0, Math.min(index, list.length - 1))] ?? [minX(), maxX()];
    return rand(pair[0], pair[1]);
  }

  function perchSpot(index: number): number {
    const list = wings();
    const pair = list[Math.max(0, Math.min(index, list.length - 1))] ?? [minX(), maxX()];
    const lo = Math.max(pair[0], corner);
    const hi = Math.min(pair[1], width - corner - size);
    return hi > lo ? rand(lo, hi) : (pair[0] + pair[1]) / 2;
  }

  function later(ms: number, fn: () => void): void {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (alive) fn();
    }, ms);
  }

  function stopWalk(): void {
    window.clearTimeout(fidgetTimer);
    if (!walk) return;
    const now = new DOMMatrixReadOnly(getComputedStyle(mover).transform);
    walk.cancel();
    walk = undefined;
    place(now.m41);
    pet.classList.remove("walking", "hurry");
  }

  function walkTo(to: number, bodiesPerSecond: number, then?: () => void): void {
    stopWalk();
    standUp();
    const from = x;
    const distance = Math.abs(to - from);
    if (distance < 1) {
      then?.();
      return;
    }
    face(to > from ? 1 : -1);
    const duration = (distance / (size * BODY * bodiesPerSecond)) * 1000;
    pet.classList.add("walking");
    pet.classList.toggle("hurry", bodiesPerSecond > 2.2);
    walk = mover.animate([{ transform: `translateX(${from}px)` }, { transform: `translateX(${to}px)` }], {
      duration,
      easing: "cubic-bezier(0.35, 0, 0.65, 1)",
    });
    walk.finished.then(
      () => {
        walk = undefined;
        place(to);
        pet.classList.remove("walking", "hurry");
        then?.();
      },
      () => {},
    );
  }

  function act(name: Fidget): void {
    if (pet.classList.contains("walking")) return;
    for (const n of FIDGETS) pet.classList.remove(`act-${n}`);
    void pet.offsetWidth;
    pet.classList.add(`act-${name}`);
    window.setTimeout(() => pet.classList.remove(`act-${name}`), FIDGET_MS[name]);
  }

  function pause(): void {
    if (state !== "idle") return;
    face(chance(0.5) ? 1 : -1);
    if (chance(0.5)) {
      const name = FIDGETS[Math.floor(Math.random() * FIDGETS.length)] ?? "wave";
      fidgetTimer = window.setTimeout(
        () => {
          if (alive && state === "idle") act(name);
        },
        rand(250, 700),
      );
    }
    later(rand(2200, 4600), stroll);
  }

  function perch(index: number, stay = false): void {
    if (expanded && !stay) {
      pause();
      return;
    }
    walkTo(perchSpot(index), 1.25, () => {
      if (!stay && (state !== "idle" || expanded)) return;
      face(chance(0.5) ? 1 : -1);
      pet.classList.add("perching");
      window.clearTimeout(kickTimer);
      kickTimer = window.setTimeout(
        () => {
          if (!alive || !pet.classList.contains("perching")) return;
          pet.classList.add("is-kick");
          kickTimer = window.setTimeout(() => pet.classList.remove("is-kick"), 960);
        },
        rand(1600, 3400),
      );
      if (stay) return;
      later(rand(8000, 15_000), () => {
        standUp();
        later(400, stroll);
      });
    });
  }

  function peek(wing: number): void {
    if (!camera) {
      pause();
      return;
    }
    const edge = wing === 0 ? camera.x - size * 0.45 : camera.x + camera.width - size * 0.55;
    const back = wing === 0 ? edge - size * 1.2 : edge + size * 1.2;
    walkTo(edge, 1.3, () => {
      face(wing === 0 ? -1 : 1);
      later(rand(1200, 2000), () => walkTo(back, 1.6, pause));
    });
  }

  function nap(): void {
    walkTo(expanded ? x : perchSpot(0), 1, () => {
      pet.dataset.state = "sleeping";
      pet.classList.add(expanded ? "sitting" : "perching");
    });
  }

  function stroll(): void {
    if (state !== "idle") return;
    if (performance.now() - idleSince > 90_000) {
      nap();
      return;
    }
    const here = Math.max(0, wingOf(x));
    const list = wings();
    const roll = Math.random();
    if (camera && list.length === 2 && roll < 0.22) {
      walkTo(spotIn(here === 0 ? 1 : 0), 2.4, pause);
      return;
    }
    if (camera && list.length === 2 && roll < 0.36) {
      peek(here);
      return;
    }
    if (roll > 0.46) {
      perch(here);
      return;
    }
    walkTo(spotIn(here), rand(1.1, 1.6), pause);
  }

  function busy(): void {
    if (state !== "working") return;
    walkTo(spotIn(Math.max(0, wingOf(x))), 2.6, () => later(rand(400, 1100), busy));
  }

  function enter(next: PetState, wantPosture: PetPosture = next === "vibing" ? "perch" : "roam"): void {
    window.clearTimeout(timer);
    standUp();
    pet.dataset.state = next;
    posture = wantPosture;
    if (next !== "idle") idleSince = performance.now();
    if (reducedMotion()) {
      stopWalk();
      place(wantPosture === "perch" ? perchSpot(0) : spotIn(0));
      if (wantPosture === "perch") pet.classList.add("perching");
      return;
    }
    if (wantPosture === "perch" && next !== "idle") {
      perch(Math.max(0, wingOf(x)), true);
      return;
    }
    if (next === "idle") {
      idleSince = performance.now();
      later(rand(300, 900), stroll);
    } else if (next === "vibing") {
      perch(Math.max(0, wingOf(x)), true);
    } else if (next === "working") {
      busy();
    } else if (next === "waiting") {
      const pair = wings()[0] ?? [minX(), maxX()];
      walkTo(pair[0] + (pair[1] - pair[0]) * 0.35, 2.4, () => face(1));
    } else if (next === "done") {
      stopWalk();
      later(3200, () => api.setState("idle"));
    } else if (next === "sleeping") {
      nap();
    } else if (next === "error") {
      stopWalk();
      if (hidden(x)) place(spotIn(Math.max(0, wingOf(x))));
    }
  }

  function playReaction(kind: string, mood: string, durationMs: number): void {
    const cls = `act-${kind}`;
    window.clearTimeout(reactTimer);
    pet.classList.remove("act-notify", "act-celebrate", "act-hop", "act-wave", "act-curious", "act-error");
    if (reducedMotion()) return;
    void pet.offsetWidth;
    pet.dataset.mood = mood;
    pet.classList.add(cls);
    reactTimer = window.setTimeout(
      () => {
        pet.classList.remove(cls);
        delete pet.dataset.mood;
      },
      Math.min(Math.max(durationMs, 900), 2600),
    );
  }

  const api: PetRoam = {
    setBounds(bounds) {
      width = bounds.width;
      if (typeof bounds.corner === "number") corner = bounds.corner;
      camera = bounds.camera && bounds.camera.width > 0 ? bounds.camera : null;
      if (x > maxX() || x < minX() || hidden(x)) {
        stopWalk();
        place(posture === "perch" ? perchSpot(0) : spotIn(0));
      }
    },
    setState(next) {
      if (!PET_STATES.includes(next) || next === state) return;
      state = next;
      enter(next);
    },
    applyPresentation(pres) {
      const act = pres.activity;
      if (act) {
        const changed = !externalActive || state !== act.state || posture !== act.posture;
        externalActive = true;
        pet.dataset.tempo = act.tempo;
        if (changed) {
          state = act.state;
          enter(act.state, act.posture);
        }
      } else if (externalActive) {
        externalActive = false;
        delete pet.dataset.tempo;
        state = "idle";
        enter("idle", "roam");
      }
      const rx = pres.reaction;
      if (rx && rx.seq > lastReactionSeq) {
        lastReactionSeq = rx.seq;
        playReaction(rx.kind, rx.mood, rx.durationMs);
      }
    },
    get state() {
      return state;
    },
    poke() {
      pet.classList.remove("poke");
      void pet.offsetWidth;
      pet.classList.add("poke");
      pet.addEventListener("animationend", () => pet.classList.remove("poke"), { once: true });
      if (pet.dataset.state === "sleeping" && state === "idle") enter("idle");
    },
    notice(on) {
      pet.classList.toggle("noticed", on && !externalActive);
      if (on && state === "idle") {
        stopWalk();
        window.clearTimeout(timer);
      } else if (!on && state === "idle") {
        later(rand(600, 1400), stroll);
      }
    },
    setExpanded(on) {
      expanded = on;
      // 悬空听歌/陪伴态（posture === "perch"）展开灵动岛时继续稳坐顶栏底边晃腿，不打断松弛感
      if (on && pet.classList.contains("perching") && posture !== "perch") {
        standUp();
        if (pet.dataset.state === "sleeping") pet.classList.add("sitting");
      }
    },
    destroy() {
      alive = false;
      window.clearTimeout(timer);
      window.clearTimeout(fidgetTimer);
      window.clearTimeout(kickTimer);
      window.clearTimeout(reactTimer);
      walk?.cancel();
      mover.remove();
    },
  };

  place(spotIn(0));
  face(1);
  enter("idle");
  return api;
}
