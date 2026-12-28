/**
 * 句尾悬着的冒号去掉。词条有的是「……：{{detail}}」的样子，细节另放在别处、或根本没有细节时，
 * 填空串会剩下半句带冒号的话——不把它露给主人
 */
export const dropHangingColon = (text: string): string => text.replace(/\s*[\uFF1A:]\s*$/, "");
