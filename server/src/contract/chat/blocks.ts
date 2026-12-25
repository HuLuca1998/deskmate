/**
 * agent 的正文按 Markdown 的块切开（空行分块，围栏代码里的空行不切）。流式输出时正文只在后面接字，
 * 所以前面的块一旦后面出现了新块就再也不变：叠的时候就切好，界面只重画还在长的最后一块，
 * 每来一小段的开销和正文多长无关（不再每次把整段几千字拼成一个串再扫一遍）。
 */

export const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** 切好的块：starts 是每块在（换行统一成 \n 之后的）text 里从哪开始 */
export function splitBlocks(source: string): {
  text: string;
  chunks: string[];
  starts: number[];
} {
  // 末尾单独一个 \r 先不换：流式时 \r\n 可能被拆在两段里，下一段才知道后面是不是 \n
  const text = source.includes("\r")
    ? source.replace(/\r\n|\r(?!$)/g, "\n")
    : source;
  const chunks: string[] = [];
  const starts: number[] = [];
  let fence: string | undefined;
  let start = -1;
  let end = 0;
  for (let pos = 0; pos <= text.length; ) {
    const nl = text.indexOf("\n", pos);
    const stop = nl === -1 ? text.length : nl;
    const line = text.slice(pos, stop);
    const m = FENCE.exec(line);
    if (fence === undefined && !m && line.trim() === "") {
      if (start >= 0) {
        chunks.push(text.slice(start, end));
        starts.push(start);
      }
      start = -1;
    } else {
      // 结束的围栏要同一种字、至少和开头一样长：四个反引号里套三个反引号（写 Markdown 示例的标准写法）不算结束
      if (fence === undefined && m) fence = m[1] ?? "```";
      else if (
        fence !== undefined &&
        m &&
        (m[2] ?? "").trim() === "" &&
        m[1]?.[0] === fence[0] &&
        (m[1]?.length ?? 0) >= fence.length
      )
        fence = undefined;
      if (start < 0) start = pos;
      end = stop;
    }
    pos = stop + 1;
  }
  if (start >= 0) {
    chunks.push(text.slice(start, end));
    starts.push(start);
  }
  return { text, chunks, starts };
}

/**
 * 一段正文：done 里前 count 块已经定了，tail 是还在长的最后一块（可能带着后面的空行）。
 * done 是各版本共用、只往后加的表：一个版本只读自己的前 count 块，这些永远不变。
 * inLine：tail 停在一行有字的半截上（最后一行不是空行）。
 */
export interface Blocks {
  done: string[];
  count: number;
  tail: string;
  inLine: boolean;
}

export const newBlocks = (): Blocks => ({
  done: [],
  count: 0,
  tail: "",
  inLine: false,
});

/** 接上一小段：只切 tail 加这一段，后面出现了新块就把前面的定下来 */
export function appendBlocks(b: Blocks, piece: string): Blocks {
  // 停在有字的半截上、这一段又不换行：只是这一行变长，分不出新块，不用重切（流式时绝大多数是这样）
  if (b.inLine && !piece.includes("\n") && !piece.includes("\r"))
    return { done: b.done, count: b.count, tail: b.tail + piece, inLine: true };
  // 从旧版本接着叠（共用表里已经有别的版本加的块）：复制一份自己的
  const done = b.count === b.done.length ? b.done : b.done.slice(0, b.count);
  const s = splitBlocks(b.tail + piece);
  const last = s.chunks.length - 1;
  for (let i = 0; i < last; i++) done.push(s.chunks[i] ?? "");
  return {
    done,
    count: done.length,
    // 一块都没有（只来了空行）时 starts[-1] 是 undefined，slice 留整段
    tail: s.text.slice(s.starts[last]),
    // 末尾留着的 \r 下一段就成了换行，不算半截
    inLine:
      !s.text.endsWith("\r") &&
      s.text.slice(s.text.lastIndexOf("\n") + 1).trim() !== "",
  };
}

/** 全部的块（测试、需要整段时用） */
export const allBlocks = (b: Blocks): string[] => [
  ...b.done.slice(0, b.count),
  ...splitBlocks(b.tail).chunks,
];
