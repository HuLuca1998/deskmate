/** 写操作「是不是同一件事」的键（hooks/use-action.ts 用，纯函数，有测试） */

let unique = 0;
/** 认「是不是同一件事」的键：参数写得成 JSON 就按内容认，写不成（文件、函数）的每次都算新的 */
export function actionKey(args: readonly unknown[]): string {
  try {
    const key = JSON.stringify(args, (_k, v) => {
      if (typeof v === "function" || (typeof Blob !== "undefined" && v instanceof Blob)) throw new Error("opaque");
      return v;
    });
    if (key !== undefined) return key;
  } catch {
    // 落到下面
  }
  return `#${++unique}`;
}
