/**
 * 把 design/icons 下的 SVG 导出成各尺寸的 PNG，并打成 macOS 的 .icns。
 *
 * 跑法（Electron 在 AI 工具的命令沙箱里起不来，要在普通终端里跑）：
 *   spike/node_modules/.bin/electron design/export/export.cjs
 *
 * 导出物在 design/icons/out/，是生成的，别手改：改 SVG 再重新导出。
 * 用 Electron 的离屏渲染来画，缩放比例固定为 1，导出的像素就是写的像素，不受显示器影响。
 */
const { app, BrowserWindow } = require("electron");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ICONS = path.resolve(__dirname, "..", "icons");
const OUT = path.join(ICONS, "out");

/** app 图标：macOS 的 iconset 要这几个名字和尺寸 */
const APP_SIZES = [
  ["icon_16x16.png", 16],
  ["icon_16x16@2x.png", 32],
  ["icon_32x32.png", 32],
  ["icon_32x32@2x.png", 64],
  ["icon_128x128.png", 128],
  ["icon_128x128@2x.png", 256],
  ["icon_256x256.png", 256],
  ["icon_256x256@2x.png", 512],
  ["icon_512x512.png", 512],
  ["icon_512x512@2x.png", 1024],
];

/** 菜单栏图标：模板图，文件名必须以 Template 结尾，系统才会按菜单栏深浅反色 */
const MENUBAR_SIZES = [
  ["menubarTemplate.png", 18],
  ["menubarTemplate@2x.png", 36],
];

async function render(svgFile, size) {
  const win = new BrowserWindow({
    width: size,
    height: size,
    show: false,
    transparent: true,
    frame: false,
    webPreferences: { offscreen: true },
  });
  const svg = fs.readFileSync(svgFile, "utf8");
  const html = `<!doctype html><html><body style="margin:0;background:transparent">
<img src="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}" width="${size}" height="${size}" style="display:block"></body></html>`;
  await win.loadURL(`data:text/html;base64,${Buffer.from(html).toString("base64")}`);
  // 等图片真的画上去
  await win.webContents.executeJavaScript(
    "new Promise(r => { const i = document.images[0]; i.complete ? r() : i.onload = r; })",
  );
  await new Promise((r) => setTimeout(r, 120));
  let image = await win.webContents.capturePage();
  if (image.getSize().width !== size) image = image.resize({ width: size, height: size, quality: "best" });
  win.destroy();
  return image.toPNG();
}

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  const iconset = path.join(OUT, "Deskmate.iconset");
  fs.mkdirSync(iconset, { recursive: true });

  for (const [name, size] of APP_SIZES) {
    fs.writeFileSync(path.join(iconset, name), await render(path.join(ICONS, "app-icon.svg"), size));
  }
  fs.writeFileSync(path.join(OUT, "app-icon-1024.png"), await render(path.join(ICONS, "app-icon.svg"), 1024));
  for (const [name, size] of MENUBAR_SIZES) {
    fs.writeFileSync(path.join(OUT, name), await render(path.join(ICONS, "menubar-icon.svg"), size));
  }
  execFileSync("iconutil", ["-c", "icns", iconset, "-o", path.join(OUT, "Deskmate.icns")]);
  console.log(`EXPORT 完成：${OUT}`);
  for (const f of fs.readdirSync(OUT)) console.log(`  ${f}`);
}

app.whenReady().then(
  () => main().then(() => app.exit(0)),
  () => app.exit(1),
);
app.on("window-all-closed", () => {});
process.on("unhandledRejection", (err) => {
  console.error("EXPORT 失败", err);
  app.exit(1);
});
