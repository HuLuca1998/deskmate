/**
 * 宠物在灵动岛上的活动：没事的时候溜达，有事的时候按状态换走法。
 *
 * 岛上的布局（以岛的左边为 0）：
 *
 *   |  左翼  |######## 摄像头 ########|  右翼  |
 *   0        camera.x       camera.x+camera.width     width
 *
 * 有刘海的 MacBook 上，摄像头那一块是硬件挡住的，什么都看不见。所以：
 *   - 停下来的地方一定在两翼里，不会停在摄像头底下；
 *   - 可以从摄像头后面穿过去（看上去是钻进去、从另一边钻出来）；
 *   - 可以走到摄像头边上探个头，半个身子藏着，再缩回来。
 *   - 可以坐到岛的下沿上，两条腿从岛边垂下来晃（岛展开成面板时站起来收腿）。
 *     只坐在两翼平整的地方：不坐摄像头底下（只剩腿露在外面），也不坐岛两头的圆角上。
 * 没有刘海的屏幕（camera 为 null）整条都是活动范围。
 *
 * 只动 transform：位置用外层的 translateX（Web Animations，交给显卡合成），
 * 走路的颠簸、朝向、坐下由 pet-move.css 的 class 管。系统开了「减少动态效果」时不走动，坐在左翼。
 *
 * 用法：
 *   const roam = DeskmatePet.roam(stage, { size: 22 });
 *   roam.setBounds({ width: 320, camera: { x: 70, width: 180 } });
 *   roam.setState("waiting");
 *   roam.poke();
 *   roam.destroy();
 */
(() => {
  const P = window.DeskmatePet;
  if (!P) throw new Error("先引入 pet.js 和至少一款皮肤，再引入 roam.js");

  const reduced = () =>
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /** [min, max) 之间的随机数 */
  const rand = (min, max) => min + Math.random() * (max - min);
  const chance = (p) => Math.random() < p;

  /** 身体宽占画布的比例：走路速度、两翼宽度都按身体宽算 */
  const BODY = 0.6;

  /** 停下来时随机做的小动作，和每个动作播多久（与 pet-limbs.css 里 .act-* 的动画时长一致） */
  const FIDGET_MS = { wave: 1500, stretch: 1600, hop: 620, look: 1800 };
  const FIDGETS = Object.keys(FIDGET_MS);

  /**
   * @param {HTMLElement} stage 宠物的活动区域：岛顶上那一条，宽度就是活动范围
   * @param {{ size?: number, skin?: string }} [options]
   */
  function roam(stage, options) {
    const opts = options || {};
    const size = typeof opts.size === "number" ? opts.size : 22;

    // 外层只管左右位置；里面那只宠物管样子和原地的动作
    const mover = document.createElement("div");
    mover.className = "pet-mover";
    mover.innerHTML = P.wrap({ skin: opts.skin, size, state: "idle" });
    stage.append(mover);
    const pet = /** @type {HTMLElement} */ (mover.firstElementChild);

    let width = stage.clientWidth || 200;
    /** @type {{ x: number, width: number } | null} */
    let camera = null;
    let state = "idle";
    let x = 0;
    let facing = 1;
    /** @type {Animation | undefined} */
    let walk;
    let timer = 0;
    /** 停下来以后等着做小动作的计时器 */
    let fidgetTimer = 0;
    let alive = true;
    /** 多久没事了：没事久了就去睡觉 */
    let idleSince = performance.now();

    /** 宠物左边缘能到的范围，两头各留半个身位 */
    const minX = () => size * 0.25;
    const maxX = () => Math.max(minX(), width - size * 1.25);

    /** 这个位置停下来会不会被摄像头挡住（身体超过一半在摄像头底下就算） */
    function hidden(at) {
      if (!camera) return false;
      const center = at + size / 2;
      return center > camera.x && center < camera.x + camera.width;
    }

    /** 岛下沿两头是圆角，坐不住；坐的地方离两头至少这么远 */
    let corner = 12;
    /** 岛是不是展开着：展开时下沿下面是面板，不是边缘，不能坐 */
    let expanded = false;

    /** 两翼：能停下来的区间 [[from, to], ...] */
    function wings() {
      if (!camera) return [[minX(), maxX()]];
      const left = [minX(), camera.x - size * 0.9];
      const right = [camera.x + camera.width - size * 0.1, maxX()];
      return [left, right].filter(([a, b]) => b - a > size * 0.5);
    }

    function wingOf(at) {
      const list = wings();
      const center = at + size / 2;
      return list.findIndex(([a, b]) => center >= a && center <= b + size);
    }

    function place(at) {
      x = at;
      mover.style.transform = `translateX(${at}px)`;
    }

    function face(dir) {
      facing = dir;
      pet.classList.toggle("face-left", dir < 0);
      pet.classList.toggle("face-right", dir > 0);
    }

    function setPetState(next) {
      pet.dataset.state = next;
    }

    function standUp() {
      pet.classList.remove("perching", "sitting");
    }

    /** 能坐的位置：在翼里，离两头的圆角够远 */
    function perchSpot(index) {
      const list = wings();
      const [a, b] = list[Math.max(0, Math.min(index, list.length - 1))] || [minX(), maxX()];
      const lo = Math.max(a, corner);
      const hi = Math.min(b, width - corner - size);
      return hi > lo ? rand(lo, hi) : (a + b) / 2;
    }

    /** 坐到岛的下沿上，腿垂下去晃一会儿，再站起来接着溜达 */
    function perch(index) {
      if (expanded) return pause();
      walkTo(perchSpot(index), 1.2, () => {
        if (state !== "idle" || expanded) return;
        face(chance(0.5) ? 1 : -1);
        pet.classList.add("perching");
        later(rand(7000, 15000), () => {
          standUp();
          later(400, stroll);
        });
      });
    }

    function stopWalk() {
      clearTimeout(fidgetTimer);
      if (!walk) return;
      // 停在当前实际的位置，不跳回去也不跳到终点
      const now = new DOMMatrixReadOnly(getComputedStyle(mover).transform);
      walk.cancel();
      walk = undefined;
      place(now.m41);
      pet.classList.remove("walking", "hurry");
    }

    /** 走到 to，速度是每秒多少个身位；走完调用 then */
    function walkTo(to, bodiesPerSecond, then) {
      stopWalk();
      standUp();
      const from = x;
      const distance = Math.abs(to - from);
      if (distance < 1) {
        then?.();
        return;
      }
      face(to > from ? 1 : -1);
      // 身位按身体宽算（画布的六成），不按画布算：画布上面一截是留给天线的
      const duration = (distance / (size * BODY * bodiesPerSecond)) * 1000;
      pet.classList.add("walking");
      pet.classList.toggle("hurry", bodiesPerSecond > 2.2);
      walk = mover.animate(
        [{ transform: `translateX(${from}px)` }, { transform: `translateX(${to}px)` }],
        { duration, easing: "cubic-bezier(0.35, 0, 0.65, 1)" },
      );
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

    function later(ms, fn) {
      clearTimeout(timer);
      timer = window.setTimeout(() => alive && fn(), ms);
    }

    /** 在某个翼里随便挑一个点 */
    function spotIn(index) {
      const list = wings();
      const [a, b] = list[Math.max(0, Math.min(index, list.length - 1))] || [minX(), maxX()];
      return rand(a, b);
    }

    // ---------- 平常：溜达 ----------

    function stroll() {
      if (state !== "idle") return;
      // 没事超过一分半就去睡觉，省电（一直走动的动画在菜单栏里是有开销的）
      if (performance.now() - idleSince > 90_000) {
        nap();
        return;
      }
      const here = Math.max(0, wingOf(x));
      const list = wings();
      const roll = Math.random();
      if (camera && list.length === 2 && roll < 0.22) {
        // 穿过摄像头到另一边：在摄像头底下走快一点，像是钻过去
        const there = here === 0 ? 1 : 0;
        walkTo(spotIn(there), 2.4, pause);
        return;
      }
      if (camera && list.length === 2 && roll < 0.36) {
        peek(here);
        return;
      }
      if (roll > 0.72) {
        perch(here);
        return;
      }
      // 在这一边走几步
      walkTo(spotIn(here), rand(1.1, 1.6), pause);
    }

    /** 停下来：原地张望一会儿（pet.css 的平常状态会眨眼、左右看），一半的时候顺便做个小动作 */
    function pause() {
      if (state !== "idle") return;
      face(chance(0.5) ? 1 : -1);
      if (chance(0.5)) {
        const name = FIDGETS[Math.floor(Math.random() * FIDGETS.length)];
        fidgetTimer = window.setTimeout(() => alive && state === "idle" && act(name), rand(250, 700));
      }
      later(rand(2200, 4600), stroll);
    }

    /** 做一个一次性的小动作（pet-limbs.css 的 .act-*），播完拿掉；走起来就停 */
    function act(name) {
      const ms = FIDGET_MS[name];
      if (!ms || pet.classList.contains("walking")) return;
      for (const n of FIDGETS) pet.classList.remove(`act-${n}`);
      void pet.offsetWidth;
      pet.classList.add(`act-${name}`);
      window.setTimeout(() => pet.classList.remove(`act-${name}`), ms);
    }

    /** 走到摄像头边上探头：半个身子藏进去，看一会儿再缩回来 */
    function peek(wing) {
      if (!camera) return pause();
      const edge = wing === 0 ? camera.x - size * 0.45 : camera.x + camera.width - size * 0.55;
      const back = wing === 0 ? edge - size * 1.2 : edge + size * 1.2;
      walkTo(edge, 1.3, () => {
        // 朝外看，像是从后面探出头
        face(wing === 0 ? -1 : 1);
        later(rand(1200, 2000), () => walkTo(back, 1.6, pause));
      });
    }

    /** 没事久了：坐到左翼的岛边上睡觉，腿垂着不晃（岛展开着就原地坐下睡） */
    function nap() {
      walkTo(expanded ? x : perchSpot(0), 1, () => {
        setPetState("sleeping");
        pet.classList.add(expanded ? "sitting" : "perching");
      });
    }

    // ---------- 有事的时候 ----------

    /** 在干活：两翼里来回小跑，停得短 */
    function busy() {
      if (state !== "working") return;
      const here = Math.max(0, wingOf(x));
      walkTo(spotIn(here), 2.6, () => later(rand(400, 1100), busy));
    }

    /** 走到最显眼的地方站定：离摄像头最远、也不贴边的位置 */
    function standOut(then) {
      const list = wings();
      const [a, b] = list[0];
      walkTo(a + (b - a) * 0.35, 2.4, then);
    }

    function enter(next) {
      clearTimeout(timer);
      standUp();
      setPetState(next);
      if (next !== "idle") idleSince = performance.now();
      if (reduced()) {
        stopWalk();
        place(spotIn(0));
        return;
      }
      if (next === "idle") {
        idleSince = performance.now();
        later(rand(300, 900), stroll);
      } else if (next === "working") {
        busy();
      } else if (next === "waiting") {
        // 等你点头：走出来站定，在原地跳（跳由 pet.css 的 waiting 管）
        standOut(() => face(1));
      } else if (next === "done") {
        // 做完了：原地高兴一会儿，再回去溜达
        stopWalk();
        later(3200, () => api.setState("idle"));
      } else if (next === "sleeping") {
        nap();
      } else if (next === "error") {
        // 出错：立刻停下，在原地抖
        stopWalk();
        if (hidden(x)) place(spotIn(wingOf(x) < 0 ? 0 : wingOf(x)));
      }
    }

    const api = {
      /** 岛变宽变窄、摄像头的位置变了，都调一次 */
      setBounds(bounds) {
        width = bounds.width;
        if (typeof bounds.corner === "number") corner = bounds.corner;
        camera = bounds.camera && bounds.camera.width > 0 ? bounds.camera : null;
        // 原来的位置出界了或者被挡住了，挪回能看见的地方
        if (x > maxX() || x < minX() || hidden(x)) {
          stopWalk();
          place(spotIn(0));
        }
      },
      setState(next) {
        if (!P.STATES.includes(next) || next === state) return;
        state = next;
        enter(next);
      },
      get state() {
        return state;
      },
      /** 被点一下：压扁再弹起；睡着的会醒 */
      poke() {
        pet.classList.remove("poke");
        void pet.offsetWidth;
        pet.classList.add("poke");
        pet.addEventListener("animationend", () => pet.classList.remove("poke"), { once: true });
        if (pet.dataset.state === "sleeping" && state === "idle") enter("idle");
      },
      /** 被注意到（鼠标停在岛上）：停下来，转向用户 */
      notice(on) {
        pet.classList.toggle("noticed", on);
        if (on && state === "idle") {
          stopWalk();
          clearTimeout(timer);
        } else if (!on && state === "idle") {
          later(rand(600, 1400), stroll);
        }
      },
      /** 岛展开、收起：展开时下沿下面是面板，坐着的要站起来收腿 */
      setExpanded(on) {
        expanded = on;
        if (on && pet.classList.contains("perching")) {
          standUp();
          if (pet.dataset.state === "sleeping") pet.classList.add("sitting");
        }
      },
      /** 马上做一个小动作：wave 挥手 · stretch 伸懒腰 · hop 蹦一下 · look 东张西望 */
      act,
      element: pet,
      destroy() {
        alive = false;
        clearTimeout(timer);
        clearTimeout(fidgetTimer);
        walk?.cancel();
        mover.remove();
      },
    };

    place(spotIn(0));
    face(1);
    enter("idle");
    return api;
  }

  P.roam = roam;
})();
