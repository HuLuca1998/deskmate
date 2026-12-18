/**
 * 舞台上那张客户端画面（关窗时截的 JPEG，data: 地址）。
 * 不交给 <img>：浏览器会把每次解码出来的整窗位图留在图片缓存里，开合几次就攒下几十 MB 不还（adr-035 补记）。
 * 改成自己解码成位图、画到画布上，画完马上释放位图；收尾时把画布清成 0×0，内存当场还掉（stage-app.tsx）。
 * 这里只放不碰 DOM 的那一步，好在 Node 里测。
 */

/** data: 地址拆成 Blob；不是 base64 的 data: 地址就不认（舞台只会收到主进程交的 base64 JPEG） */
export function dataUrlToBlob(url: string): Blob | undefined {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(url);
  if (!m) return undefined;
  let text: string;
  try {
    text = atob(m[2] as string);
  } catch {
    return undefined;
  }
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return new Blob([bytes], { type: m[1] });
}
