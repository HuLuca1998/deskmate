/**
 * 项目环境变量（adr-031 §2）：名字和用途是公开的，值只进 agent 进程的环境、接口不往外给。
 * 这里只有两边共用的检查：名字长什么样、哪些名字不许占。
 */

/** 一个项目最多几条 */
export const PROJECT_VARS_MAX = 100;
/** 用途最长几个字 */
export const VAR_PURPOSE_MAX = 500;
/** 值最长多少（够放一把私钥） */
export const VAR_VALUE_MAX = 16_384;

const NAME = /^[A-Z_][A-Z0-9_]{0,63}$/;

/** 改了会弄坏 agent 进程或 Deskmate 自己的：不许当项目变量 */
const RESERVED = new Set([
  "PATH",
  "HOME",
  "SHELL",
  "USER",
  "LOGNAME",
  "PWD",
  "TMPDIR",
  "LANG",
  "TERM",
  "NODE_OPTIONS",
  "CODEX_CONFIG",
  "CODEX_HOME",
]);

/** 能不能当项目变量的名字：大写字母、数字、下划线，不以数字开头，不占保留名和 DESKMATE_ 开头的 */
export function varNameOk(name: unknown): name is string {
  return (
    typeof name === "string" &&
    NAME.test(name) &&
    !RESERVED.has(name) &&
    !name.startsWith("DESKMATE_")
  );
}
