import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * 把示例项目做成一个 Git 仓库（serve.ts --test）：几次提交、一个本地的裸仓库当远端、本地领先一个提交，
 * 工作区插件的 Git 页、推送确认框在无头自查里才有东西可看。只在临时目录里，不读主人的 git 配置和钩子。
 */
export function seedGitRepo(project: string): void {
  const remote = `${project}-remote.git`;
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Deskmate Check",
    GIT_AUTHOR_EMAIL: "check@deskmate.invalid",
    GIT_COMMITTER_NAME: "Deskmate Check",
    GIT_COMMITTER_EMAIL: "check@deskmate.invalid",
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, env, stdio: "ignore" });
  const commit = (file: string, text: string, message: string) => {
    fs.mkdirSync(path.dirname(path.join(project, file)), { recursive: true });
    fs.writeFileSync(path.join(project, file), text);
    git(project, "add", "-A");
    git(project, "commit", "-q", "-m", message);
  };
  git(project, "init", "-q", "-b", "main");
  git(project, "add", "-A");
  git(project, "commit", "-q", "-m", "Initial commit");
  commit(
    "src/greet.ts",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: 写进示例仓库的源码，本来就是字面量
    "export const greet = (n: string) => `hi ${n}`;\n",
    "Add greet",
  );
  commit("docs/notes.md", "# Notes\n\nFirst draft.\n", "Add notes");
  git(path.dirname(remote), "init", "-q", "--bare", "-b", "main", remote);
  git(project, "remote", "add", "origin", remote);
  git(project, "push", "-q", "-u", "origin", "main");
  commit("src/hello.ts", "export const hello = 2;\n", "Bump hello");
  fs.writeFileSync(
    path.join(project, "README.md"),
    "# Headless check project\n\nEdited.\n",
  );
}
