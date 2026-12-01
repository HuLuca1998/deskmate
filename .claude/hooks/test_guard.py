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

    def test_generated_icons_blocked_with_how_to(self):
        r = self.blocked({"tool_input": {"file_path": str(ROOT / "design/icons/out/Deskmate.icns")}})
        self.assertIn("export.cjs", r.stderr)

    def test_generated_skin_blocked(self):
        self.blocked({"tool_input": {"file_path": str(ROOT / "design/pet/skins/furkid.js")}})

    def test_build_output_blocked(self):
        self.blocked({"tool_input": {"file_path": str(ROOT / "spike/test-client/dist/main.js")}})

    def test_app_build_output_blocked(self):
        self.blocked({"tool_input": {"file_path": str(ROOT / "app/dist/node/main/index.js")}})
        self.blocked({"tool_input": {"file_path": str(ROOT / "build/Deskmate.app/Contents/Info.plist")}})

    def test_relative_path_resolves_against_event_cwd(self):
        self.blocked({"cwd": str(ROOT / "design"), "tool_input": {"file_path": "icons/out/a.png"}})

    def test_codex_patch_text_is_checked(self):
        patch = "*** Begin Patch\n*** Update File: design/pet/skins/furkid.js\n@@\n-a\n+b\n*** End Patch\n"
        self.blocked({"cwd": str(ROOT), "tool_input": {"command": ["apply_patch", patch]}}, env_root=False)
        self.blocked({"cwd": str(ROOT), "tool_input": {"input": patch}}, env_root=False)

    def test_acpp_sibling_is_read_only(self):
        self.blocked({"tool_input": {"file_path": str(main_checkout().parent / "acpp/README.md")}})

    def test_normal_source_allowed(self):
        self.allowed({"tool_input": {"file_path": str(ROOT / "design/pet/skins/mochi.js")}})
        self.allowed({"tool_input": {"file_path": str(ROOT / "spike/test-client/src/main.ts")}})
        self.allowed({"tool_input": {"file_path": str(ROOT / "app/src/main/index.ts")}})

    def test_garbage_input_allowed(self):
        r = subprocess.run([sys.executable, "-I", str(GUARD), "pre-tool-use"], input="not json",
                           capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0)


class PostToolUse(unittest.TestCase):
    def test_spike_ts_gets_formatted(self):
        if not (ROOT / "spike/node_modules/.bin/biome").exists():
            self.skipTest("spike 还没 npm install")
        f = ROOT / "spike/test-client/src/__guard_probe.ts"
        try:
            f.write_text("export const   x =   [1,2,3]\n")
            r = run("post-tool-use", {"tool_input": {"file_path": str(f)}})
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(f.read_text(), "export const x = [1, 2, 3];\n")
        finally:
            f.unlink(missing_ok=True)

    def test_app_ts_gets_formatted_by_root_biome(self):
        if not (ROOT / "node_modules/.bin/biome").exists():
            self.skipTest("仓库根还没 npm install")
        f = ROOT / "app/src/__guard_probe.ts"
        try:
            f.write_text("export const   y =   {a:1}\n")
            run("post-tool-use", {"tool_input": {"file_path": str(f)}})
            self.assertEqual(f.read_text(), "export const y = { a: 1 };\n")
        finally:
            f.unlink(missing_ok=True)

    def test_files_outside_spike_untouched(self):
        f = ROOT / "design/__guard_probe.js"
        try:
            f.write_text("const   x =   1\n")
            run("post-tool-use", {"tool_input": {"file_path": str(f)}})
            self.assertEqual(f.read_text(), "const   x =   1\n")
        finally:
            f.unlink(missing_ok=True)


if __name__ == "__main__":
    unittest.main(verbosity=1)
