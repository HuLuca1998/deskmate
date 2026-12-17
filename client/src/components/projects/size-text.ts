/** 磁盘大小给人看：KB 起，到 MB、GB；量不了是空串 */
export function sizeText(kb: number | undefined): string {
  if (kb === undefined) return "";
  if (kb < 1024) return `${kb} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}
