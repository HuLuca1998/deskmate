#!/usr/bin/env python3
"""guard.py 的测试：真的起一个子进程，按 Claude / Codex 两种 payload 喂进去，看退出码和格式化结果。

    python3 -I .claude/hooks/test_guard.py
"""

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
GUARD = HERE / "guard.py"


def run(event: str, payload: dict, env_root: bool = True) -> subprocess.CompletedProcess:
    env = dict(os.environ)
    env.pop("CLAUDE_PROJECT_DIR", None)
    if env_root:
        env["CLAUDE_PROJECT_DIR"] = str(ROOT)
    return subprocess.run([sys.executable, "-I", str(GUARD), event], input=json.dumps(payload),
                          capture_output=True, text=True, cwd=ROOT, env=env, timeout=30)


def main_checkout() -> Path:
    out = subprocess.run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
                         capture_output=True, text=True, cwd=ROOT, check=True)
    return Path(out.stdout.strip()).parent


class PreToolUse(unittest.TestCase):
    def blocked(self, payload, **kw):
        r = run("pre-tool-use", payload, **kw)
        self.assertEqual(r.returncode, 2, r.stderr)
        self.assertIn("拒绝改", r.stderr)
        return r

    def allowed(self, payload):
        r = run("pre-tool-use", payload)
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_build_output_blocked(self):
        r = self.blocked({"tool_input": {"file_path": str(ROOT / "build/server/index.js")}})
        self.assertIn("make build", r.stderr)
        self.blocked({"tool_input": {"file_path": str(ROOT / "build/app/Deskmate.app/Contents/Info.plist")}})

    def test_shadcn_ui_blocked(self):
        r = self.blocked({"tool_input": {"file_path": str(ROOT / "client/src/components/ui/button.tsx")}})
        self.assertIn("shadcn", r.stderr)

    def test_relative_path_resolves_against_event_cwd(self):
        self.blocked({"cwd": str(ROOT / "build"), "tool_input": {"file_path": "client/index.html"}})

    def test_codex_patch_text_is_checked(self):
        patch = "*** Begin Patch\n*** Update File: build/server/index.js\n@@\n-a\n+b\n*** End Patch\n"
        self.blocked({"cwd": str(ROOT), "tool_input": {"command": ["apply_patch", patch]}}, env_root=False)
        self.blocked({"cwd": str(ROOT), "tool_input": {"input": patch}}, env_root=False)

    def test_acpp_sibling_is_read_only(self):
        self.blocked({"tool_input": {"file_path": str(main_checkout().parent / "acpp/README.md")}})

    def test_normal_source_allowed(self):
        self.allowed({"tool_input": {"file_path": str(ROOT / "server/src/index.ts")}})
        self.allowed({"tool_input": {"file_path": str(ROOT / "client/src/app.tsx")}})

    def test_garbage_input_allowed(self):
        r = subprocess.run([sys.executable, "-I", str(GUARD), "pre-tool-use"], input="not json",
                           capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0)


class PostToolUse(unittest.TestCase):
    def test_server_ts_gets_formatted_by_its_biome(self):
        if not (ROOT / "server/node_modules/.bin/biome").exists():
            self.skipTest("server 还没装依赖（make install）")
        f = ROOT / "server/src/__guard_probe.ts"
        try:
            f.write_text("export const   y =   {a:1}\n")
            run("post-tool-use", {"tool_input": {"file_path": str(f)}})
            self.assertEqual(f.read_text(), "export const y = { a: 1 };\n")
        finally:
            f.unlink(missing_ok=True)

    def test_tmp_untouched(self):
        # tmp/ 不进 git（测试客户端、设计草稿，adr-007），钩子不替它格式化
        (ROOT / "tmp").mkdir(exist_ok=True)
        f = ROOT / "tmp/__guard_probe.ts"
        try:
            f.write_text("const   x =   1\n")
            run("post-tool-use", {"tool_input": {"file_path": str(f)}})
            self.assertEqual(f.read_text(), "const   x =   1\n")
        finally:
            f.unlink(missing_ok=True)


if __name__ == "__main__":
    unittest.main(verbosity=1)
