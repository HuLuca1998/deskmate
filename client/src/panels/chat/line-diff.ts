/** 逐行比较两段文本（纯函数，有测试）：回执的改动、工具卡上的改动和行数都用它 */

export type DiffLine = { kind: "same" | "add" | "del"; text: string };

const MAX_LCS_CELLS = 200_000;

function toLines(text: string): string[] {
  if (text.length === 0) return [];
  return text.replace(/\r\n|\r/g, "\n").split("\n");
}

/** 按行比较两段文本（LCS，先剥公共前后缀；超长时退化为整块删+增，保证线性耗时） */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = toLines(before);
  const b = toLines(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) {
    tail++;
  }
  const out: DiffLine[] = [];
  for (let i = 0; i < head; i++) out.push({ kind: "same", text: a[i] ?? "" });

  const aMid = a.slice(head, a.length - tail);
  const bMid = b.slice(head, b.length - tail);
  const m = aMid.length;
  const n = bMid.length;

  if (m === 0) {
    for (const text of bMid) out.push({ kind: "add", text });
  } else if (n === 0) {
    for (const text of aMid) out.push({ kind: "del", text });
  } else if (m * n > MAX_LCS_CELLS) {
    for (const text of aMid) out.push({ kind: "del", text });
    for (const text of bMid) out.push({ kind: "add", text });
  } else {
    const cols = n + 1;
    const dp = new Uint32Array((m + 1) * cols);
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i * cols + j] =
          aMid[i] === bMid[j]
            ? (dp[(i + 1) * cols + (j + 1)] ?? 0) + 1
            : Math.max(dp[(i + 1) * cols + j] ?? 0, dp[i * cols + (j + 1)] ?? 0);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (aMid[i] === bMid[j]) {
        out.push({ kind: "same", text: aMid[i] ?? "" });
        i++;
        j++;
      } else if ((dp[(i + 1) * cols + j] ?? 0) >= (dp[i * cols + (j + 1)] ?? 0)) {
        out.push({ kind: "del", text: aMid[i] ?? "" });
        i++;
      } else {
        out.push({ kind: "add", text: bMid[j] ?? "" });
        j++;
      }
    }
    while (i < m) out.push({ kind: "del", text: aMid[i++] ?? "" });
    while (j < n) out.push({ kind: "add", text: bMid[j++] ?? "" });
  }

  for (let i = a.length - tail; i < a.length; i++) out.push({ kind: "same", text: a[i] ?? "" });
  return out;
}
