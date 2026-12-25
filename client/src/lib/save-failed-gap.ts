/** 两次「没存上」的提示至少隔多久：拖滑杆、拖颜色一秒改很多次，每次失败都提示会刷屏 */
export const SAVE_FAILED_GAP_MS = 5000;

/** 这次失败该不该提示（上一次提示是什么时候） */
export const shouldNotifySaveFailed = (now: number, last: number | undefined): boolean =>
  last === undefined || now - last >= SAVE_FAILED_GAP_MS;
