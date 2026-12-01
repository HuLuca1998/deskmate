# design/ · 设计资源的源文件

吉祥物、app 图标、菜单栏图标的源文件和导出物。标准和尺寸全文在 [docs/rules/11-assets.md](../docs/rules/11-assets.md)，改之前先读。
**设计新的宠物形象、改样子或加动作**，照 skill [design-pet](../.agents/skills/design-pet/SKILL.md) 的步骤做（Claude、Codex 会自动用，Gemini 直接读这份文件）。
`icons/out/` 和 `pet/skins/furkid.js` 是生成物，手改会被钩子拦下。

## 放什么

| 路径 | 是什么 |
| --- | --- |
| `pet/pet.js` | 宠物的骨架：天线、眼睛、手、脚、腿、头上的东西，以及 `register` / `markup` / `wrap` |
| `pet/pet.css` · `pet-move.css` · `pet-limbs.css` | 宠物的全部动作，按顺序引入：部件和六种状态 · 走路、坐岛边、被点一下、被注意到 · 手、脚、停下来的小动作 |
| `pet/roam.js` | 宠物在灵动岛上走到哪、什么时候停、什么时候做小动作 |
| `pet/skins/` | 皮肤，一款一个文件。`mochi.js` 团子是默认，`kitten.js` 小猫是示例，`fluff.js` 绒绒是原创的毛茸茸款（带垂耳和围巾） |
| `icons/app-icon.svg` | app 图标的源文件 |
| `icons/menubar-icon.svg` | 菜单栏图标（模板图）的源文件 |
| `icons/out/` | **生成的**导出物：`.icns`、iconset、菜单栏 PNG。不手改 |
| `export/export.cjs` | 把 SVG 导出成各尺寸 PNG 和 `.icns` |
| `preview.html` | 一页看全：岛上的宠物、状态 × 皮肤、尺寸、图标 |

## 坑

- **`pet/` 是纯 JS，不经编译**，测试客户端和预览页直接用 `<script>` 引入（先 `pet.js`，再皮肤）。别在里面写 TypeScript 语法，也别加依赖。正式骨架照这份的形状和动作改写成组件，以这里为准。
- **预览页要经本地服务器打开**，直接打开文件时浏览器面板只给静态快照，脚本不跑：
  在仓库根跑 `python3 -m http.server 8765 --bind 127.0.0.1`，打开 `http://127.0.0.1:8765/design/preview.html`。
  第 6 节的界面图标读的是测试客户端的编译结果，没编过就先 `npm --prefix spike run build -w test-client`。
- 导出要在普通终端里跑 Electron：`spike/node_modules/.bin/electron design/export/export.cjs`。
- 宠物的动作也守动效规矩：只动 transform 和 opacity，换眼睛靠几组眼睛淡入淡出，不改路径。
- 引入宠物要三个样式表都引、按上面的顺序。加皮肤只加一个 `skins/<id>.js`，并在 `preview.html` 和测试客户端的 `static/island.html` 里各加一行 `<script>`。
