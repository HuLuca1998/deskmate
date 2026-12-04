/**
 * 错误边界接住的东西整理成能显示、能记日志的样子（error-boundary.tsx 用）。
 * 抛出来的不一定是 Error：字符串、对象、undefined 都可能，一律当 unknown 收。
 */

export interface Failure {
  name: string;
  message: string;
}

const MAX = 300;

const clip = (text: string) => (text.length > MAX ? `${text.slice(0, MAX)}…` : text);

export function describeError(error: unknown): Failure {
  if (error instanceof Error) return { name: error.name || "Error", message: clip(error.message) };
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string")
    return { name: "Error", message: clip(error.message) };
  return { name: "Error", message: clip(String(error)) };
}

/** 重试的键变了（比如换了一个对话、主题换了）就该清掉出错状态重新画；长度不同也算变了 */
export function keysChanged(prev: readonly unknown[] | undefined, next: readonly unknown[] | undefined): boolean {
  if (prev === next) return false;
  if (!prev || !next || prev.length !== next.length) return true;
  return prev.some((v, i) => !Object.is(v, next[i]));
}
