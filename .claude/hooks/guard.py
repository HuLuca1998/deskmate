#!/usr/bin/env python3
"""守护钩子：把几条「零例外」的规矩从劝阻变成拦截，并在编辑后当场格式化。

AGENTS.md 写的是建议，钩子才是保证：必须每次都守的用钩子拦，文档只负责解释为什么。

    PreToolUse   编辑落在生成物上，或者落在只读的 acpp 仓库里 → exit 2 拒绝，并说清该去哪儿改
    PostToolUse  刚写完的 TypeScript / JSON / CSS → Biome 格式化（正式代码用根的，spike/ 用它自己的）

Claude 和 Codex 的钩子协议同构（stdin 一个 JSON、exit 2 = 阻断、stderr 回给模型），
但两边的工具名不一样，所以这里不认工具名，只从 payload 里捞文件路径。

    guard.py pre-tool-use | post-tool-use
"""

import json
import os
import re
import subprocess
import sys
from pathlib import Path

# 生成物：(匹配相对仓库根的路径, 豁免, 为什么, 该去哪儿改)。
# 判据统一是「这个文件是别处生成的，手改下次生成就被覆盖」。
PROTECTED = [
    (re.compile(r"^design/icons/out/"), None,
     "生成物：design/export/export.cjs 导出的图标",
     "改 design/icons/*.svg，再在终端跑 spike/node_modules/.bin/electron design/export/export.cjs"),
    (re.compile(r"^design/pet/skins/furkid\.js$"), None,
     "生成物：design/pet/pixel/furkid.mjs 画出来的像素皮肤",
     "改 design/pet/pixel/furkid.mjs，再跑 node design/pet/pixel/furkid.mjs"),
    (re.compile(r"^spike/[^/]+/dist/"), None,
     "生成物：tsc 编译结果",
     "改同一个包的 src/，再 npm --prefix spike run build"),
    (re.compile(r"^app/dist/"), None,
     "生成物：tsc 和 Vite 的编译结果",
     "改 app/src/，再 npm start 或 npm run build -w @deskmate/app"),
    (re.compile(r"^build/"), None,
     "生成物：scripts/build-macos-app.sh 打出来的 .app",
     "改源码再重新打包；发布由用户发起"),
]

# 只读的兄弟仓库：前身项目 acpp 只看不改（AGENTS.md §6）
READ_ONLY_SIBLINGS = {"acpp": "acpp 是前身项目，只读参考，不改那边的任何文件"}

FMT_SPIKE = re.compile(r"^spike/.*(/src/.*\.ts|\.json)$")
# 根 biome.json 管的范围：除了 spike/、design/、.claude/、各处 dist 和 node_modules
FMT_ROOT = re.compile(r"\.(ts|tsx|json|css)$")
NOT_ROOT = re.compile(r"^(spike|design|\.claude)/|(^|/)(dist|node_modules)/")


def repo_root() -> Path:
    """Claude 给 $CLAUDE_PROJECT_DIR；Codex 没有这个变量，问 git。"""
    env = os.environ.get("CLAUDE_PROJECT_DIR")
    if env:
        return Path(env).resolve()
    return git_path("--show-toplevel") or Path.cwd().resolve()


def main_checkout(root: Path) -> Path:
    """主仓库的根：在 worktree 里时 root 是 .claude/worktrees/<名字>，兄弟仓库要从主仓库算。"""
    common = git_path("--git-common-dir", root)
    return common.parent if common else root


def git_path(flag: str, cwd: Path | None = None) -> Path | None:
    try:
        out = subprocess.run(["git", "rev-parse", "--path-format=absolute", flag],
                             capture_output=True, text=True, timeout=5, cwd=cwd)
        if out.returncode == 0 and out.stdout.strip():
            return Path(out.stdout.strip()).resolve()
    except (OSError, subprocess.SubprocessError):
        pass
    return None


def event_cwd(payload) -> Path:
    """两家的事件 JSON 都带 cwd；没有就用进程的。"""
    c = payload.get("cwd") if isinstance(payload, dict) else None
    return Path(c).resolve() if isinstance(c, str) and c else Path.cwd().resolve()


PATCH_FILE = re.compile(r"^\*\*\* (?:Add|Update|Delete) File: (.+)$", re.M)


def paths_in(payload) -> list[str]:
    """从任意形状的 payload 里捞出文件路径：键名带 path / file 的字符串（Claude 的 Edit / Write），
    以及补丁正文里的「*** Update File: 路径」（Codex 的 apply_patch 只给一整段补丁，没有路径字段）。"""
    found: list[str] = []

    def walk(node):
        if isinstance(node, dict):
            for k, v in node.items():
                if isinstance(v, str) and re.search(r"path|file", k, re.I):
                    found.append(v)
                elif isinstance(v, str):
                    found.extend(m.strip() for m in PATCH_FILE.findall(v))
                else:
                    walk(v)
        elif isinstance(node, str):
            found.extend(m.strip() for m in PATCH_FILE.findall(node))
        elif isinstance(node, list):
            for v in node:
                walk(v)

    walk(payload)
    return found


def absolute(p: str, base: Path) -> Path:
    q = Path(p)
    return (q if q.is_absolute() else base / q).resolve()


def relative(p: Path, root: Path) -> str | None:
    try:
        return p.relative_to(root).as_posix()
    except ValueError:
        return None


def pre_tool_use(payload, root: Path) -> int:
    base = event_cwd(payload)
    siblings = main_checkout(root).parent
    for raw in paths_in(payload):
        full = absolute(raw, base)
        for name, why in READ_ONLY_SIBLINGS.items():
            if relative(full, siblings / name) is not None:
                sys.stderr.write(f"拒绝改 {full}：{why}。\n")
                return 2
        rel = relative(full, root)
        if not rel:
            continue
        for pat, exempt, why, instead in PROTECTED:
            if pat.search(rel) and not (exempt and exempt.search(rel)):
                sys.stderr.write(f"拒绝改 {rel}：{why}。\n改法：{instead}。\n")
                return 2
    return 0


def post_tool_use(payload, root: Path) -> int:
    base = event_cwd(payload)
    for raw in paths_in(payload):
        rel = relative(absolute(raw, base), root)
        if not rel or not (root / rel).is_file():
            continue
        if FMT_SPIKE.search(rel):
            biome_format(root / "spike", rel[len("spike/"):])
        elif FMT_ROOT.search(rel) and not NOT_ROOT.search(rel):
            biome_format(root, rel)
    return 0


def biome_format(cwd: Path, rel: str) -> None:
    biome = cwd / "node_modules/.bin/biome"
    if biome.exists():
        run([str(biome), "format", "--write", rel], cwd)


def run(cmd: list[str], cwd: Path) -> None:
    try:
        subprocess.run(cmd, cwd=cwd, capture_output=True, timeout=30)
    except (OSError, subprocess.SubprocessError):
        pass  # 格式化是顺手的事，工具不在就算了，verify 里的 lint 仍然会拦


def main() -> int:
    event = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        payload = json.loads(sys.stdin.read() or "{}")
    except json.JSONDecodeError:
        return 0
    root = repo_root()
    if event == "pre-tool-use":
        return pre_tool_use(payload, root)
    if event == "post-tool-use":
        return post_tool_use(payload, root)
    return 0


if __name__ == "__main__":
    sys.exit(main())
