/**
 * 子进程用的环境（adr-018 §1）：启动时读一次主人的 shell，agent、MCP 下游都从这里取。
 * 读完之前要起进程的先等它（readyChildEnv）；没人登记要读（测试、自查）时直接用 app 自己的环境。
 */

let current: Record<string, string> | undefined;
let pending: Promise<void> | undefined;
let release: (() => void) | undefined;

const own = (): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env))
    if (v !== undefined) env[k] = v;
  return env;
};

/** 启动时登记：环境还在读，之后要起进程的先等 */
export function expectChildEnv(): void {
  if (current || pending) return;
  pending = new Promise((resolve) => {
    release = resolve;
  });
}

export function setChildEnv(env: Record<string, string>): void {
  current = env;
  release?.();
  release = undefined;
  pending = undefined;
}

/** 现在的子进程环境（还没读完就是 app 自己的） */
export function childEnv(): Record<string, string> {
  return current ?? own();
}

export async function readyChildEnv(): Promise<Record<string, string>> {
  if (pending) await pending;
  return childEnv();
}
