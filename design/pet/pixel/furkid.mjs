/**
 * 生成像素风皮肤「毛孩子」：照着用户家的猫画的正面坐姿全身像（2026-12-01，用户给的照片）。
 *
 * 跑法：node design/pet/pixel/furkid.mjs   → 写出 design/pet/skins/furkid.js（生成物，别手改）
 *
 * 做法：在 32×32 的像素格上，用几何形状描出尾巴、身子、腿、头、耳朵（后画的盖住先画的），
 * 再按位置铺花色（灰色虎斑、白、额头白条、鼻子两边的灰胡子）和虎斑纹，
 * 然后加明暗（左上亮、右下暗）和一圈外轮廓，最后把同色的横向连续像素合成一个矩形输出成 SVG。
 * 像素格放在 40×40 画布的 x 4–36、y 1–33，底边落在基线 y=33 上（11-assets §2）。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const N = 32;
const OX = 4;
const OY = 1;

/** 颜色。名字是给人看的，值是十六进制 */
const C = {
  K: "#3a3634", // 外轮廓
  G: "#8f8984", // 灰色虎斑底色
  H: "#a9a39e", // 灰色的亮面
  D: "#615b57", // 虎斑纹、灰色的暗面
  W: "#fbfaf7", // 白
  S: "#dcd6ce", // 白色的暗面
  P: "#f0a9b2", // 耳朵里的粉
  N: "#8a6466", // 鼻子
  T: "#3e9f94", // 项圈
};

// ---------- 形状 ----------

const inEllipse = (x, y, cx, cy, rx, ry) =>
  ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;

function inTriangle(x, y, [a, b, c]) {
  const s = (p, q, r) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1]);
  const pt = [x, y];
  const d1 = s(pt, a, b);
  const d2 = s(pt, b, c);
  const d3 = s(pt, c, a);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

const mirror = (pts) => pts.map(([x, y]) => [31 - x, y]);

/** 每一部分：名字、在不在里面。顺序就是画的先后，后画的盖住先画的 */
const TAIL = [
  [22.6, 30.4],
  [24.8, 30.6],
  [26.8, 29.8],
  [28.1, 28.2],
  [28.7, 26.2],
  [28.5, 24.2],
  [27.9, 22.6],
];
const EAR_L = [
  [6.6, 6.4],
  [8.2, 1.1],
  [12.6, 3.6],
];
const EAR_R = mirror(EAR_L);
const PARTS = [
  ["tail", (x, y) => TAIL.some(([cx, cy]) => inEllipse(x, y, cx, cy, 1.75, 1.75))],
  [
    "body",
    (x, y) =>
      inEllipse(x, y, 15.5, 25.4, 9.2, 6.7) ||
      inEllipse(x, y, 15.5, 20, 6.6, 3.6) ||
      (y > 28 && y < 31.9 && Math.abs(x - 15.5) < 8.8),
  ],
  [
    "legs",
    (x, y) =>
      y > 24.5 &&
      y < 31.95 &&
      ((x > 11.7 && x < 14.95) || (x > 16.05 && x < 19.3)),
  ],
  [
    "head",
    (x, y) =>
      inEllipse(x, y, 15.5, 9.8, 9.6, 7.3) ||
      inEllipse(x, y, 10, 13, 3.8, 3) ||
      inEllipse(x, y, 21, 13, 3.8, 3),
  ],
  ["ear", (x, y) => inTriangle(x, y, EAR_L) || inTriangle(x, y, EAR_R)],
];

// ---------- 画 ----------

/** grid[y][x] = { part, color } 或 null */
const grid = Array.from({ length: N }, () => Array(N).fill(null));
for (let y = 0; y < N; y++) {
  for (let x = 0; x < N; x++) {
    const px = x + 0.5;
    const py = y + 0.5;
    for (const [part, inside] of PARTS) {
      if (inside(px, py)) grid[y][x] = { part, color: "W" };
    }
  }
}

/** 花色：哪里灰、哪里白 */
function colorOf(part, px, py) {
  const dx = Math.abs(px - 15.5);
  if (part === "ear") {
    const inner =
      inTriangle(px, py, [
        [8.1, 5.4],
        [8.8, 2.6],
        [11.4, 4.0],
      ]) ||
      inTriangle(px, py, mirror([
        [8.1, 5.4],
        [8.8, 2.6],
        [11.4, 4.0],
      ]));
    return inner ? "P" : "G";
  }
  if (part === "tail") return "G";
  if (part === "head") {
    // 额头正中的白条：上面细，越往下越宽，到鼻子
    const blaze = py > 3 && dx < 0.55 + (py - 3) * 0.3;
    // 鼻子两边的灰胡子
    const whisker =
      inEllipse(px, py, 13.2, 13.6, 1.2, 0.8) || inEllipse(px, py, 17.8, 13.6, 1.2, 0.8);
    if (whisker) return "G";
    if (blaze && py < 12.8) return "W";
    if (py < 12) return "G";
    if (dx > 6 && py < 14) return "G";
    return "W";
  }
  if (part === "legs") return "W";
  // 身子：胸口和肚子白，两侧和背灰
  if (dx > 5.6 && py < 30.6) return "G";
  if (dx > 4.6 && py > 21 && py < 27) return "G";
  return "W";
}

for (let y = 0; y < N; y++) {
  for (let x = 0; x < N; x++) {
    const cell = grid[y][x];
    if (cell) cell.color = colorOf(cell.part, x + 0.5, y + 0.5);
  }
}

/** 虎斑纹：灰色上加深色的条 */
for (let y = 0; y < N; y++) {
  for (let x = 0; x < N; x++) {
    const cell = grid[y][x];
    if (!cell || cell.color !== "G") continue;
    const px = x + 0.5;
    const py = y + 0.5;
    if (cell.part === "head" && py < 8.5) {
      // 额头上几道竖纹
      if ([11, 13, 18, 20].includes(x) && py > 4) cell.color = "D";
    } else if (cell.part === "head") {
      // 两颊一道横纹
      if (y === 11 && (x <= 8 || x >= 23)) cell.color = "D";
    } else if (cell.part === "body") {
      // 身子两侧斜着的条
      if ((py + Math.abs(px - 15.5) * 0.45) % 3 < 1) cell.color = "D";
    } else if (cell.part === "tail") {
      if ((px + py) % 3.4 < 1.1) cell.color = "D";
    }
  }
}

/** 项圈：头和身子交界那一行 */
for (let x = 0; x < N; x++) {
  const cell = grid[17][x];
  if (cell && cell.part === "body" && Math.abs(x + 0.5 - 15.5) < 6) cell.color = "T";
}

/** 鼻子 */
grid[13][15] = { part: "head", color: "N" };
grid[13][16] = { part: "head", color: "N" };
grid[14][15] = { part: "head", color: "D" };
grid[14][16] = { part: "head", color: "D" };

/** 明暗：左上没有东西就亮一级，右下没有东西就暗一级 */
const filled = (x, y) => x >= 0 && y >= 0 && x < N && y < N && grid[y][x] !== null;
const LIGHTER = { G: "H", D: "G" };
const DARKER = { W: "S", G: "D", H: "G" };
const shade = grid.map((row, y) =>
  row.map((cell, x) => {
    if (!cell) return null;
    if (cell.color === "T" || cell.color === "N" || cell.color === "P") return cell.color;
    if (!filled(x + 1, y + 1) || !filled(x + 1, y)) return DARKER[cell.color] ?? cell.color;
    if (!filled(x - 1, y - 1) || !filled(x, y - 1)) return LIGHTER[cell.color] ?? cell.color;
    return cell.color;
  }),
);

/** 头的下沿、两条前腿之间加一道暗线，分出层次 */
for (let x = 0; x < N; x++) {
  for (let y = 1; y < N; y++) {
    const up = grid[y - 1][x];
    const cell = grid[y][x];
    if (up && cell && up.part === "head" && cell.part !== "head" && shade[y][x] === "W") {
      shade[y][x] = "S";
    }
  }
}
for (let y = 25; y < 32; y++) {
  if (grid[y][15] && grid[y][15].part !== "legs") shade[y][15] = "S";
}

/** 外轮廓：空格子上下左右挨着东西就画成轮廓色 */
const out = shade.map((row) => row.slice());
for (let y = 0; y < N; y++) {
  for (let x = 0; x < N; x++) {
    if (shade[y][x]) continue;
    if (filled(x - 1, y) || filled(x + 1, y) || filled(x, y - 1) || filled(x, y + 1)) {
      out[y][x] = "K";
    }
  }
}

// ---------- 输出 ----------

/** 把一组格子合成横向的矩形，按颜色分组，输出 SVG 片段。only 决定只输出哪些格子 */
function rects(only) {
  const byColor = new Map();
  for (let y = 0; y < N; y++) {
    let x = 0;
    while (x < N) {
      const c = out[y][x];
      if (!c || !only(x, y)) {
        x++;
        continue;
      }
      let w = 1;
      while (x + w < N && out[y][x + w] === c && only(x + w, y)) w++;
      if (!byColor.has(c)) byColor.set(c, []);
      byColor.get(c).push(`M${OX + x} ${OY + y}h${w}v1h-${w}z`);
      x += w;
    }
  }
  return [...byColor]
    .map(([c, d]) => `<path class="pet-pixel" fill="${C[c]}" d="${d.join("")}"/>`)
    .join("");
}

// 站着的前腿（坐到岛边时收起来）：腿的那几列、第 27 行往下；两只脚分开，走路时交替迈
const isLeg = (x, y) => y >= 28 && ((x >= 11 && x <= 14) || (x >= 16 && x <= 19));
const legA = (x, y) => isLeg(x, y) && x <= 14;
const legB = (x, y) => isLeg(x, y) && x >= 16;
const bodyArt = rects((x, y) => !isLeg(x, y));

/** 一只像素眼睛。x、y 是左上角那一格（像素格坐标） */
function px(color, x, y, w = 1, h = 1) {
  return `<path class="pet-pixel" fill="${color}" d="M${OX + x} ${OY + y}h${w}v${h}h-${w}z"/>`;
}
const IRIS = "#c4bd48";
const PUPIL = "#1b1917";
function openEye(x, y) {
  return (
    px(C.K, x, y, 3, 1) +
    px(IRIS, x, y + 1, 3, 2) +
    px(PUPIL, x + 1, y + 1, 1, 2) +
    px("#ffffff", x, y + 1)
  );
}
const happyEye = (x, y) => px(C.K, x, y + 2) + px(C.K, x + 1, y + 1) + px(C.K, x + 2, y + 2);
const closedEye = (x, y) => px(C.K, x, y + 1) + px(C.K, x + 1, y + 2) + px(C.K, x + 2, y + 1);
const crossEye = (x, y) =>
  px(C.K, x, y) + px(C.K, x + 2, y) + px(C.K, x + 1, y + 1) + px(C.K, x, y + 2) + px(C.K, x + 2, y + 2);
// 两只眼睛的左上角：左眼第 10–12 列、右眼第 19–21 列，第 9–11 行
const EYES = [
  [10, 9],
  [19, 9],
];
const eyes = (fn) => EYES.map(([x, y]) => fn(x, y)).join("");

const skin = {
  id: "furkid",
  name: "毛孩子",
  body: `<g class="pet-pixel-art">${bodyArt}<g class="pet-stand"><g class="pet-step-a">${rects(legA)}</g><g class="pet-step-b">${rects(legB)}</g></g></g>`,
  eyeArt: {
    open: eyes(openEye),
    happy: eyes(happyEye),
    closed: eyes(closedEye),
    cross: eyes(crossEye),
  },
  layout: {
    // 眼睛中心（画布坐标），眨眼、看向一边都以它为准
    eyes: [
      [OX + 11.5, OY + 10.5],
      [OX + 20.5, OY + 10.5],
    ],
    mouth: null,
    cheeks: [],
    // 状态灯：项圈正中的铃铛
    light: [OX + 16, OY + 18.4],
    legs: [
      [OX + 13.2, OY + 28.8],
      [OX + 17.8, OY + 28.8],
    ],
  },
  colors: {
    body: C.W,
    shade: C.S,
    ink: C.K,
    line: C.K,
    paw: C.P,
  },
};

const here = path.dirname(fileURLToPath(import.meta.url));
const target = path.join(here, "..", "skins", "furkid.js");
const banner = `/**
 * 皮肤「毛孩子」：照着用户家的猫画的像素风正面坐姿全身像（2026-12-01，用户给的照片）。
 * 灰色虎斑加白、额头细白条、小折耳、黄绿色眼睛、白爪子、虎斑尾巴；状态灯是项圈上的铃铛。
 * 这是生成物：改 design/pet/pixel/furkid.mjs，再跑 node design/pet/pixel/furkid.mjs。
 */
`;
fs.writeFileSync(target, `${banner}window.DeskmatePet.register(${JSON.stringify(skin, null, 2)});\n`);
console.log(`写出 ${path.relative(process.cwd(), target)}`);
