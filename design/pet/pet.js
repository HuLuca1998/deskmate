/**
 * Deskmate 的宠物：住在灵动岛里的小家伙。
 *
 * 宠物 = 共用的骨架和动作 + 可替换的皮肤。
 *   - 骨架（本文件）：天线和状态灯、四组眼睛、腮红、嘴、手、脚、腿、头上的感叹号 / 星星 / Z，以及它们的层级和 class 名。
 *   - 动作（pet.css、pet-move.css、pet-limbs.css）：六种状态、走路、坐岛边、手和小动作，全部按 class 名作用在骨架上。
 *   - 皮肤（skins/*.js）：只画身体（和耳朵、尾巴这类装饰），给出眼睛、嘴、腮红、天线的位置和配色。
 * 所以加一款新宠物只要写一个皮肤文件，动作不用重写。约定的全文见 docs/rules/11-assets.md。
 *
 * 没有依赖、不用编译，测试客户端和预览页直接用 <script> 引入（先本文件，再皮肤文件）。
 *
 * 状态（外层元素的 data-state）：idle 平常 · working 在干活 · waiting 等你点头 ·
 * done 做完了 · sleeping 睡着了 · error 出错了
 */
(() => {
  /** 画布 40×40 单位，原点左上；身体底边落在 y=33 这条基线上 */
  const CANVAS = 40;

  const skins = new Map();

  /** 登记一款皮肤；同 id 的后来者覆盖前者 */
  function register(skin) {
    if (!skin || typeof skin.id !== "string" || typeof skin.body !== "string") {
      throw new TypeError("皮肤至少要有 id 和 body");
    }
    skins.set(skin.id, skin);
  }

  /** 皮肤没给的位置用这一套（就是默认的「团子」） */
  const DEFAULT_LAYOUT = {
    eyes: [
      [15.5, 22],
      [24.5, 22],
    ],
    mouth: [20, 26.5],
    cheeks: [
      [12.4, 26],
      [27.6, 26],
    ],
    antenna: [20, 9.4],
    /** 两条腿的根部（胯），腿从这里往下垂 12 个单位，平时藏在身体后面，坐到岛边上时才露出来 */
    legs: [
      [16.2, 30.5],
      [23.8, 30.5],
    ],
  };

  /**
   * 一条腿：胶囊形，脚尖一点暗色。原点在胯，往下长。
   * w 是粗细、len 是长度（皮肤的 layout.legSize，默认 [3.1, 10.4]）；矮胖的身子配短粗的腿才好看。
   */
  function leg(cx, top, side, w, len) {
    const r = +(w / 2).toFixed(2);
    return `<g class="pet-leg ${side}"><path class="pet-leg-body" d="M${+(cx - r).toFixed(2)} ${top}v${len}a${r} ${r} 0 0 0 ${w} 0V${top}z"/><ellipse class="pet-foot" cx="${cx}" cy="${+(top + len + r * 0.32).toFixed(2)}" rx="${+(r * 1.13).toFixed(2)}" ry="${+(r * 0.68).toFixed(2)}"/></g>`;
  }

  /**
   * 一只小手：胶囊形，原点在肩膀，往下垂。画在身体后面，平时只露出一点手尖，
   * 抬起来（挥手、欢呼、伸懒腰）才看得见。转动的轴心是肩膀，pet-limbs.css 里 transform-origin 按这个形状算好了。
   */
  function arm(x, y, side) {
    return `<g class="pet-arm ${side}"><path class="pet-arm-body" d="M${x - 1.5} ${y}v4.4a1.5 1.5 0 0 0 3 0V${y}a1.5 1.5 0 0 0-3 0z"/></g>`;
  }

  /** 站着的一只脚：扁圆，大半藏在身体底下，底边踩在基线上 */
  function sole(x, y, side) {
    return `<ellipse class="pet-sole ${side}" cx="${x}" cy="${y}" rx="2.6" ry="1.3"/>`;
  }

  /**
   * 一只睁着的眼睛。k 是眼睛的大小倍数（Q 版角色眼睛大，k 取 1.3–1.5）；
   * iris 为真时下半部分加一块有颜色的虹膜，再加一大一小两点高光，眼睛才有神。
   */
  function eye(cx, cy, k, iris) {
    const r = (n) => +(n * k).toFixed(2);
    const irisPart = iris
      ? `<ellipse class="pet-iris" cx="${cx}" cy="${+(cy + r(0.85)).toFixed(2)}" rx="${r(1.45)}" ry="${r(1.55)}"/>`
      : "";
    return `<g class="pet-eye"><ellipse cx="${cx}" cy="${cy}" rx="${r(1.9)}" ry="${r(2.6)}"/>${irisPart}<circle class="pet-glint" cx="${+(cx - r(0.62)).toFixed(2)}" cy="${+(cy - r(1)).toFixed(2)}" r="${r(0.66)}"/>${iris ? `<circle class="pet-glint" cx="${+(cx + r(0.7)).toFixed(2)}" cy="${+(cy + r(1.05)).toFixed(2)}" r="${r(0.32)}"/>` : ""}</g>`;
  }

  /** 眯眼笑、闭眼、叉眼，都以眼睛中心为准画，跟着眼睛的大小缩放 */
  function happy(cx, cy, k) {
    return `<path d="M${+(cx - 1.9 * k).toFixed(2)} ${+(cy + 0.8 * k).toFixed(2)}q${+(1.9 * k).toFixed(2)} ${+(-2.6 * k).toFixed(2)} ${+(3.8 * k).toFixed(2)} 0"/>`;
  }
  function closed(cx, cy, k) {
    return `<path d="M${+(cx - 1.9 * k).toFixed(2)} ${+(cy + 0.2 * k).toFixed(2)}q${+(1.9 * k).toFixed(2)} ${+(1.9 * k).toFixed(2)} ${+(3.8 * k).toFixed(2)} 0"/>`;
  }
  function cross(cx, cy, k) {
    const a = +(1.3 * k).toFixed(2);
    const b = +(2.6 * k).toFixed(2);
    return `<path d="M${+(cx - a).toFixed(2)} ${+(cy - a).toFixed(2)}l${b} ${b}m0-${b}l-${b} ${b}"/>`;
  }

  /** 皮肤的配色写成外层元素上的 CSS 变量，主题色（天线灯）不归皮肤管 */
  function colorStyle(skin) {
    const c = skin.colors || {};
    const pairs = [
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
      .filter(([, v]) => typeof v === "string")
      .map(([k, v]) => `${k}:${v}`)
      .join(";");
  }

  /**
   * 画一只宠物。
   * @param {{ skin?: string, label?: string }} [options]
   * @returns {string} 一段 SVG；外层套一个带 class="pet"、data-state 和皮肤配色的元素，见 wrap()
   */
  function markup(options) {
    const opts = options || {};
    const skin = skins.get(opts.skin) || skins.get("mochi") || skins.values().next().value;
    if (!skin) throw new Error("还没有登记任何皮肤");
    const layout = { ...DEFAULT_LAYOUT, ...(skin.layout || {}) };
    const [[lx, ly], [rx, ry]] = layout.eyes;
    const [mx, my] = layout.mouth || [20, 26.5];
    const [ax, ay] = layout.antenna || [20, 9.4];
    // 状态灯默认长在天线顶上；皮肤给了 layout.light 就不画天线，灯挂在那个位置（比如项圈上的铃铛），画在最前面
    const light = Array.isArray(layout.light) ? layout.light : null;
    // layout.sprout：天线画成一根嫩芽，茎上两片小叶子（颜色来自 colors.extra），顶上的花苞就是状态灯
    const sprout = layout.sprout
      ? `<path class="pet-leaf" d="M${ax} ${ay - 1.6}c-.7-1.6-2.3-2.4-4-2 .5 1.6 2.1 2.5 4 2z"/><path class="pet-leaf" d="M${ax} ${ay - 2.4}c.8-1.4 2.3-2 3.8-1.5-.6 1.4-2.1 2-3.8 1.5z"/>`
      : "";
    const antenna = light
      ? ""
      : `<g class="pet-antenna">
        <path class="pet-stalk" d="M${ax} ${ay}${layout.sprout ? `q-.5-2.3.2-4.6` : `V${ay - 4.6}`}"/>
        ${sprout}
        <circle class="pet-halo" cx="${ax}" cy="${ay - 5.8}" r="3.6"/>
        <circle class="pet-bulb" cx="${ax}" cy="${ay - 5.8}" r="2.05"/>
      </g>`;
    const arms = Array.isArray(layout.arms)
      ? `<g class="pet-arms">${arm(layout.arms[0][0], layout.arms[0][1], "l")}${arm(layout.arms[1][0], layout.arms[1][1], "r")}</g>`
      : "";
    const soles = Array.isArray(layout.feet)
      ? `<g class="pet-soles">${sole(layout.feet[0][0], layout.feet[0][1], "l")}${sole(layout.feet[1][0], layout.feet[1][1], "r")}</g>`
      : "";
    const charm = light
      ? `<g class="pet-antenna pet-charm"><circle class="pet-halo" cx="${light[0]}" cy="${light[1]}" r="3"/><circle class="pet-bulb" cx="${light[0]}" cy="${light[1]}" r="1.6"/><circle class="pet-glint" cx="${light[0] - 0.5}" cy="${light[1] - 0.5}" r="0.42"/></g>`
      : "";
    const [[hlx, hly], [hrx, hry]] = layout.legs;
    const [lw, ll] = Array.isArray(layout.legSize) ? layout.legSize : [3.1, 10.4];
    const k = typeof layout.eyeSize === "number" ? layout.eyeSize : 1;
    const iris = Boolean(skin.colors && skin.colors.iris);
    const label = opts.label || skin.name || "Deskmate";
    // 像素风的皮肤自己画四套眼睛（eyeArt），不用骨架画的矢量眼睛
    const art = skin.eyeArt || null;
    const cheeks = layout.cheeks
      .map(([x, y]) => `<ellipse class="pet-cheek" cx="${x}" cy="${y}" rx="1.9" ry="1.1"/>`)
      .join("");
    return `<svg class="pet-svg" viewBox="0 0 ${CANVAS} ${CANVAS}" role="img" aria-label="${label}">
  <g class="pet-extras">
    <g class="pet-alert"><rect x="29.4" y="1.2" width="8.2" height="9.6" rx="4.1"/><path d="M33.5 3.4v3.4"/><circle cx="33.5" cy="8.6" r="0.75"/></g>
    <g class="pet-sparkles">
      <path class="pet-spark a" d="M5 9.5l.9-2.1.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9z"/>
      <path class="pet-spark b" d="M34 14.6l.6-1.4.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6z"/>
    </g>
    <g class="pet-zzz"><text class="z a" x="29" y="12">z</text><text class="z b" x="32.5" y="7">z</text></g>
  </g>
  <g class="pet-hop">
    <g class="pet-squash">
      <g class="pet-legs">${leg(hlx, hly, "l", lw, ll)}${leg(hrx, hry, "r", lw, ll)}</g>
      ${soles}
      ${arms}
      <g class="pet-back">${skin.back || ""}</g>
      ${antenna}
      <g class="pet-skin">${skin.body}</g>
      <g class="pet-face">
        ${cheeks}
        <g class="pet-look">
          <g class="pet-eyes pet-eyes-open">${art ? art.open : eye(lx, ly, k, iris) + eye(rx, ry, k, iris)}</g>
          <g class="pet-eyes pet-eyes-happy${art ? " pet-pixel-eyes" : ""}">${art ? art.happy : happy(lx, ly, k) + happy(rx, ry, k)}</g>
          <g class="pet-eyes pet-eyes-closed${art ? " pet-pixel-eyes" : ""}">${art ? art.closed : closed(lx, ly, k) + closed(rx, ry, k)}</g>
          <g class="pet-eyes pet-eyes-cross${art ? " pet-pixel-eyes" : ""}">${art ? art.cross : cross(lx, ly, k) + cross(rx, ry, k)}</g>
        </g>
        ${layout.mouth ? `<path class="pet-mouth" d="M${mx - 1.3} ${my}q1.3 1 2.6 0"/>` : ""}
      </g>
      <g class="pet-front">${skin.front || ""}</g>
      ${charm}
    </g>
  </g>
</svg>`;
  }

  /** 画一只套好外层的宠物，直接塞进页面用 */
  function wrap(options) {
    const opts = options || {};
    const skin = skins.get(opts.skin) || skins.get("mochi");
    const state = STATES.includes(opts.state) ? opts.state : "idle";
    const size = typeof opts.size === "number" ? opts.size : 24;
    // 画出来小于 20px 时脸上的细节看不清，去掉（规范 11-assets §3）
    const tiny = size < 20 ? " tiny" : "";
    // 放在浅色底上时身体加一圈很淡的描边，不然白色的身体和底色分不开（规范 11-assets §3）
    const light = opts.light ? " on-light" : "";
    const style = [`--pet-size:${size}px`, skin ? colorStyle(skin) : ""]
      .filter(Boolean)
      .join(";");
    return `<span class="pet${tiny}${light}" data-state="${state}" data-skin="${skin ? skin.id : ""}" style="${style}">${markup(opts)}</span>`;
  }

  /** 所有状态，按演示时轮换的顺序 */
  const STATES = ["idle", "working", "waiting", "done", "sleeping", "error"];

  /** 每个状态给人看的名字 */
  const LABELS = {
    idle: "平常",
    working: "在干活",
    waiting: "等你点头",
    done: "做完了",
    sleeping: "睡着了",
    error: "出错了",
  };

  window.DeskmatePet = {
    CANVAS,
    STATES,
    LABELS,
    register,
    markup,
    wrap,
    skins: () => [...skins.values()],
  };
})();
