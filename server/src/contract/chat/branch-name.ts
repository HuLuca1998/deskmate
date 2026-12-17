/**
 * 分支名（adr-031 §3、§4）：新对话下拉里选的基础分支、项目设置里存的，两边用同一个检查。
 */

/** 分支名能不能用：git 的规则里常见的几条，外加不许以 - 开头（免得被当成参数） */
export function branchNameOk(name: unknown): name is string {
  return (
    typeof name === "string" &&
    /^[A-Za-z0-9._/-]{1,200}$/.test(name) &&
    !name.startsWith("-") &&
    !name.startsWith("/") &&
    !name.endsWith("/") &&
    !name.endsWith(".") &&
    !name.endsWith(".lock") &&
    !name.includes("..") &&
    !name.includes("//")
  );
}
