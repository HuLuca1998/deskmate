#!/usr/bin/env bash
# 用途：把 server/ 和 client/ 打成 macOS 的 Deskmate.app（见 docs/adr-006-版本与更新.md §4、adr-007）。
#       复制 server 依赖里的 Electron.app 改名、换上 Deskmate 的图标，把编好的 build/server、build/client、图标、一份只含运行所需字段的
#       package.json 和 build-info.json（发布仓库）放进 Contents/Resources/app，改 Info.plist，ad-hoc 签名。
#       页面的依赖已打进 Vite 的包；主进程的运行依赖（server/package.json 的 dependencies，如 ACP 的 SDK）按 npm 的清单拷进
#       Contents/Resources/app/node_modules，开发依赖不带。
# 用法：scripts/build-macos-app.sh
#       APP_VERSION  版本号，缺省取 server/package.json
#       APP_OUT      产物目录，缺省 build/app
#       DESKMATE_RELEASE_REPO  发布仓库 owner/repo，写进 build-info.json；不给就是「未配置发布地址」
#       MEDIA_CONTROL_DIR  media-control 的安装目录（里面有 bin/、lib/、Frameworks/），拷进 Contents/Resources/media-control，
#                          读正在播放用（docs/adr-011-读正在播放.md）；缺省用 Homebrew 装的；都没有就不带，装好的 app 里正在播放不可用
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

VERSION="${APP_VERSION:-$(node -p "require('./server/package.json').version")}"
OUT="${APP_OUT:-$ROOT/build/app}"
REPO="${DESKMATE_RELEASE_REPO:-}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "版本号必须形如 0.2.0" >&2; exit 1; }

echo "==> 编译 app（版本 ${VERSION}）"
make build >/dev/null

BUNDLE="$OUT/Deskmate.app"
RES="$BUNDLE/Contents/Resources"
echo "==> 组装 $BUNDLE"
rm -rf "$BUNDLE"
mkdir -p "$OUT"
cp -R "$ROOT/server/node_modules/electron/dist/Electron.app" "$BUNDLE"
rm -f "$RES/default_app.asar"
mkdir -p "$RES/app"
# 和开发时 build/ 下一样的相对位置：server/ 和 client/ 并排（server/src/windows/client-window.ts 按这个找界面）。
# 测试文件也被 tsc 编了进去，装进 .app 没用，去掉
rsync -a --exclude '*.test.js' "$ROOT/build/server/" "$RES/app/server/"
rsync -a "$ROOT/build/client/" "$RES/app/client/"
# 主进程的运行依赖：npm 列出生产依赖的目录（含间接依赖），按原来的相对路径拷进 app/node_modules
(cd "$ROOT/server" && npm ls --omit=dev --all --parseable 2>/dev/null | tail -n +2) | while read -r dir; do
  rel="${dir#"$ROOT/server/"}"
  mkdir -p "$RES/app/$(dirname "$rel")"
  rsync -a "$dir/" "$RES/app/$rel/"
done
# 图标（make build 时 scripts/icons.swift 画的）：Dock 图标换掉 Electron 的（Info.plist 认 electron.icns 这个名字），
# 菜单栏模板图和 PNG 放在 server/ 旁边，主进程按相对位置找（server/src/windows/menubar.ts）
cp "$ROOT/build/icons/Deskmate.icns" "$RES/electron.icns"
rsync -a --exclude 'Deskmate.iconset' --exclude 'Deskmate.icns' "$ROOT/build/icons/" "$RES/app/icons/"

# media-control（BSD-3）：主进程在 Resources/media-control/bin/media-control 找它（server/src/media/media-control.ts）
MC_DIR="${MEDIA_CONTROL_DIR:-}"
if [[ -z "$MC_DIR" ]] && command -v brew >/dev/null 2>&1; then
  MC_DIR="$(brew --prefix media-control 2>/dev/null || true)"
fi
if [[ -z "$MC_DIR" || ! -x "$MC_DIR/bin/media-control" ]]; then
  for fallback in /opt/homebrew/opt/media-control /usr/local/opt/media-control; do
    if [[ -x "$fallback/bin/media-control" ]]; then
      MC_DIR="$fallback"
      break
    fi
  done
fi
if [[ -n "$MC_DIR" && -x "$MC_DIR/bin/media-control" ]]; then
  echo "==> 带上 media-control（${MC_DIR}）"
  mkdir -p "$RES/media-control"
  for part in bin lib Frameworks; do
    [[ -d "$MC_DIR/$part" ]] && rsync -a "$MC_DIR/$part" "$RES/media-control/"
  done
else
  echo "==> 没找到 media-control，不带：装好的 app 里正在播放不可用（brew install media-control 后重新打包）" >&2
fi

PLIST="$BUNDLE/Contents/Info.plist"
plutil -replace CFBundleName -string Deskmate "$PLIST"
plutil -replace CFBundleDisplayName -string Deskmate "$PLIST"
plutil -replace CFBundleIdentifier -string app.deskmate.desktop "$PLIST"
plutil -replace CFBundleShortVersionString -string "$VERSION" "$PLIST"
plutil -replace CFBundleVersion -string "$VERSION" "$PLIST"
# 系统问权限时弹框里那句「拿来做什么」：换掉 Electron 自带的英文（product.md 第 62 条）。
# 屏幕录制、辅助功能没有这样的键，弹框由系统自己写
plutil -replace NSMicrophoneUsageDescription -string "Deskmate 用麦克风来做语音对话和语音输入。" "$PLIST"
plutil -replace NSAudioCaptureUsageDescription -string "Deskmate 用它来录下语音对话。" "$PLIST"
plutil -replace NSCameraUsageDescription -string "Deskmate 现在不用摄像头。" "$PLIST"

# 重签会改写 Mach-O，先记录原始外壳。
SHELL_HASH=$(node scripts/shell-fingerprint.mjs "$BUNDLE")
SHELL_HASH="$SHELL_HASH" VERSION="$VERSION" REPO="$REPO" OUTDIR="$RES/app" node -e '
const fs = require("node:fs");
const src = require("./server/package.json");
const out = process.env.OUTDIR;
fs.writeFileSync(`${out}/package.json`, JSON.stringify({
  name: src.name, productName: src.productName, version: process.env.VERSION,
  type: src.type, main: "server/index.js",
}, null, 2));
const commit = require("node:child_process").execSync("git rev-parse --short HEAD").toString().trim();
fs.writeFileSync(`${out}/build-info.json`, JSON.stringify({
  shell: process.env.SHELL_HASH, repo: process.env.REPO || null, commit, builtAt: new Date().toISOString(),
}, null, 2));
'

echo "==> ad-hoc 签名"
codesign --force --deep --sign - "$BUNDLE" >/dev/null 2>&1

echo "完成：${BUNDLE}（版本 ${VERSION}，发布仓库 ${REPO:-未配置}）"
