#!/usr/bin/env bash
# 用途：打包并发布 macOS 版到 GitHub Releases（照 acpp 的 scripts/release-macos.sh，
#       见 docs/adr-006-版本与更新.md §4）：构建 Deskmate.app → zip → git tag → gh release create。
#       App 里「设置 → 关于与更新」读的就是这些 Release。
# 发布由用户发起（AGENTS.md 硬规矩 14）：这个脚本只给人跑，AI 不跑。
# 用法：scripts/release-macos.sh [版本号] [说明文件]
#       版本号形如 0.2.0（不带 v）；缺省按上个 tag「逢十进位」递增：0.5.3 → 0.5.4，
#       0.5.9 → 0.6.0，0.9.9 → 1.0.0。跳版本要显式给版本号。说明缺省取上个 tag 以来的提交标题。
# 前置：仓库有 GitHub 远端、gh 已登录、工作区干净。同一版本号重跑会因 tag 已存在而失败。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

VERSION="${1:-}"
NOTES_FILE="${2:-}"

if [ -z "$VERSION" ]; then
  LAST_TAG="$(git describe --tags --abbrev=0 2>/dev/null || true)"
  [ -n "$LAST_TAG" ] || { echo "没有历史 tag，第一次发布请显式给版本号" >&2; exit 1; }
  BASE="${LAST_TAG#v}"
  [[ "$BASE" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "上个 tag $LAST_TAG 不是 x.y.z，请显式给版本号" >&2; exit 1; }
  IFS=. read -r MAJOR MINOR PATCH <<<"$BASE"
  # 逢十进位：每段满 9 就向上进，版本号读起来像序号
  if [ "$PATCH" -lt 9 ]; then
    PATCH=$((PATCH + 1))
  elif [ "$MINOR" -lt 9 ]; then
    MINOR=$((MINOR + 1)); PATCH=0
  else
    MAJOR=$((MAJOR + 1)); MINOR=0; PATCH=0
  fi
  VERSION="$MAJOR.$MINOR.$PATCH"
  echo "==> 没给版本号，按上个 tag（${LAST_TAG}）逢十进位：$VERSION"
fi
TAG="v$VERSION"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "版本号必须形如 0.2.0（不带 v）" >&2; exit 1; }

# 发布仓库从 origin 读：git@github.com:owner/repo.git 或 https://github.com/owner/repo(.git)
REMOTE="$(git remote get-url origin 2>/dev/null || true)"
REPO="$(printf '%s' "$REMOTE" | sed -nE 's#^(git@github\.com:|https://github\.com/)([^/]+/[^/]+)$#\2#p' | sed 's/\.git$//')"
[ -n "$REPO" ] || { echo "origin 不是 GitHub 仓库（现在是：${REMOTE:-没有}），没法发布" >&2; exit 1; }
git diff --quiet && git diff --cached --quiet || { echo "工作区有未提交的改动，先提交再发布" >&2; exit 1; }
git rev-parse -q --verify "refs/tags/$TAG" >/dev/null && { echo "tag $TAG 已存在，换个版本号" >&2; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "gh 没登录：先跑 gh auth login" >&2; exit 1; }

# 别的会话做完没合回来的分支：最近 3 天有提交、却不在当前分支里的，列出来提醒（不拦）。
# 2026-12-08 发 0.2.8 时漏了「对话行前的 agent 图标」那个分支，用户以为版本回退了。RELEASE_BASE 只给试这段用。
SINCE=$(( $(date +%s) - 3 * 86400 ))
UNMERGED=""
while read -r branch when; do
  [ "$when" -ge "$SINCE" ] || continue
  n="$(git rev-list --count "${RELEASE_BASE:-HEAD}..refs/heads/$branch")"
  if [ "$n" -gt 0 ]; then UNMERGED="${UNMERGED}\n    ${branch}（多 ${n} 个提交）"; fi
done < <(git for-each-ref --format='%(refname:short) %(committerdate:unix)' refs/heads)
if [ -n "$UNMERGED" ]; then
  printf '==> 注意：这些分支最近有提交、还没合进来，确认不是漏了：%b\n' "$UNMERGED"
fi

if [ -z "$NOTES_FILE" ]; then
  NOTES_FILE="$(mktemp)"
  LAST_TAG="$(git describe --tags --abbrev=0 2>/dev/null || true)"
  RANGE="${LAST_TAG:+$LAST_TAG..HEAD}"
  git log ${RANGE:+"$RANGE"} --no-merges --pretty='- %s' >"$NOTES_FILE"
  echo "==> 发布说明（来自 git log）"
  sed 's/^/    /' "$NOTES_FILE"
fi

# 发布的构建落在单独的目录，不碰 build/app 里主人可能正在用的那份
OUT="$ROOT/build/release"
APP_VERSION="$VERSION" APP_OUT="$OUT" DESKMATE_RELEASE_REPO="$REPO" scripts/build-macos-app.sh

ARCH="$(uname -m)"
ZIP="$OUT/Deskmate-$VERSION-darwin-$ARCH.zip"
echo "==> 打 zip：$(basename "$ZIP")"
rm -f "$ZIP"
ditto -ck --keepParent "$OUT/Deskmate.app" "$ZIP"

APP_TGZ="$OUT/Deskmate-$VERSION-app.tar.gz"
MANIFEST="$OUT/Deskmate-$VERSION-manifest.json"
tar -czf "$APP_TGZ" -C "$OUT/Deskmate.app/Contents/Resources" app

ELECTRON="$(node -p "require('./server/node_modules/electron/package.json').version")"
SHELL_HASH="$(node -p 'require(process.argv[1]).shell' "$OUT/Deskmate.app/Contents/Resources/app/build-info.json")"
APP_SIZE="$(stat -f '%z' "$APP_TGZ")"
FULL_SIZE="$(stat -f '%z' "$ZIP")"
APP_SHA="$(shasum -a 256 "$APP_TGZ")"
FULL_SHA="$(shasum -a 256 "$ZIP")"
cat >"$MANIFEST" <<EOF
{
  "version": "$VERSION",
  "shell": "$SHELL_HASH",
  "electron": "$ELECTRON",
  "arch": "$ARCH",
  "app": { "name": "$(basename "$APP_TGZ")", "size": $APP_SIZE, "sha256": "${APP_SHA%% *}" },
  "full": { "name": "$(basename "$ZIP")", "size": $FULL_SIZE, "sha256": "${FULL_SHA%% *}" }
}
EOF

echo "==> 打 tag 并推送"
git tag -a "$TAG" -m "Deskmate $VERSION"
git push origin HEAD "$TAG"

echo "==> 建 GitHub Release"
gh release create "$TAG" "$ZIP" "$APP_TGZ" "$MANIFEST" --title "Deskmate $VERSION" --notes-file "$NOTES_FILE"

# 产物已经在 Release 上了，本地这份没用；中途失败时 set -e 直接退出，现场留着
rm -rf "$OUT"
echo "发布完成：${TAG}（${REPO}）"
printf '整包：%s 字节\n小包：%s 字节\n' "$FULL_SIZE" "$APP_SIZE"
